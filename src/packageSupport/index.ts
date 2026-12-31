import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

interface FieldSpec {
  label: string;
  snippet: string;
  doc: string;
}

const PACKAGE_FIELDS: FieldSpec[] = [
  { label: 'name', snippet: 'name: "${1:app}"', doc: 'Required. Package name (<=128 ASCII letters, digits, `_`, `-`, `.`).' },
  { label: 'version', snippet: 'version: "${1:0.1.0}"', doc: 'Semantic package version (used for PE `VERSIONINFO` on Windows).' },
  { label: 'entry', snippet: 'entry: "${1:app.main}"', doc: 'Default program entry point for `blood run` (`namespace.main`).' },
  { label: 'deps', snippet: 'deps: [\n    Dep { name: "${1:http}", source: .Blood }\n]', doc: 'Production dependencies (`Dep { name, source, caps? }`).' },
  { label: 'test_deps', snippet: 'test_deps: [\n    Dep { name: "${1:verify}", source: .Blood }\n]', doc: 'Test-only dependencies (not fetched by downstream consumers).' },
  { label: 'grants', snippet: 'grants: [\n    Grant { via: ["${1:dep}", "${2:sub}"], source: .Blood, caps: [${3:.Fs}] }\n]', doc: 'Capability/source grants for transitive dependencies.' },
  { label: 'caps', snippet: 'caps: [${1:.Stdio}]', doc: 'Host capabilities allowed for this package (`[]` for pure).' },
  { label: 'test_caps', snippet: 'test_caps: [${1:.Fs}]', doc: 'Additional host capabilities granted to tests.' },
  { label: 'src', snippet: 'src: ["${1:src}"]', doc: 'Source directory roots.' },
  { label: 'batches', snippet: 'batches: [\n    Batch { name: "${1:tests}", marks: [.Test, .Leaf], include: ["${2:*_tests.blood}"], exclude: [] }\n]', doc: 'Custom compilation/test batch rules.' },
  { label: 'unloaded', snippet: 'unloaded: ["${1:scripts/*.blood}"]', doc: 'Files excluded from normal package loading.' },
  { label: 'trust', snippet: 'trust: "${1}"', doc: 'Package trust configuration.' },
  { label: 'toolchain', snippet: 'toolchain: "${1:0.0.28}"', doc: 'Pinned Blood toolchain version (standalone packages).' },
  { label: 'windows', snippet: 'windows: Windows {\n    icon: "${1:app.ico}"\n    product: "${2:My App}"\n    description: "${3:Description}"\n    company: "${4:Company}"\n    copyright: "${5:Copyright}"\n}', doc: 'Windows PE `VERSIONINFO` and `.ico` resource metadata (no `rc.exe` required).' },
];

const WORKSPACE_FIELDS: FieldSpec[] = [
  { label: 'members', snippet: 'members: ["${1:app}", "${2:pkg/*}"]', doc: 'Required. Member directories (`pkg/*` one level, `pkg/**` recursive).' },
  { label: 'grants', snippet: 'grants: [\n    Grant { via: ["${1:dep}", "${2:sub}"], source: .Blood, caps: [${3:.Fs}] }\n]', doc: 'Workspace-level grants for transitive dependencies.' },
  { label: 'toolchain', snippet: 'toolchain: "${1:0.0.28}"', doc: 'Pinned Blood toolchain version for all workspace members.' },
  { label: 'default', snippet: 'default: "${1:app}"', doc: 'Default workspace member (reserved).' },
];

const CONSTRUCTORS: FieldSpec[] = [
  { label: 'Dep', snippet: 'Dep { name: "${1:http}", source: ${2:.Blood} }', doc: 'Dependency entry inside `deps` or `test_deps`.' },
  { label: 'Grant', snippet: 'Grant { via: ["${1:parent}", "${2:target}"], source: ${3:.Blood}, caps: [${4:.Fs}] }', doc: 'Transitive dependency capability grant.' },
  { label: 'Batch', snippet: 'Batch { name: "${1:tests}", marks: [.Test, .Leaf], include: ["${2:*_tests.blood}"], exclude: [] }', doc: 'Custom compilation batch definition.' },
  { label: 'Windows', snippet: 'Windows { icon: "${1:app.ico}", product: "${2:App}", description: "${3:Desc}", company: "${4:Org}", copyright: "${5:Copyright}" }', doc: 'Windows executable metadata.' },
];

const SOURCES: Array<{ name: string; snippet: string; doc: string }> = [
  { name: 'Blood', snippet: 'Blood', doc: 'First-party Blood package at the compiler\'s matching `vX.Y.Z` tag.' },
  { name: 'Path', snippet: 'Path { path: "${1:../shared}" }', doc: 'Local workspace folder relative to this package.' },
  { name: 'Git', snippet: 'Git { url: "${1:https://github.com/org/repo.git}", tag: "${2:v0.1.0}" }', doc: 'Git repository dependency (`tag`, `branch`, or `rev`, optional `path`).' },
];

const CAPABILITIES: Record<string, string> = {
  Fs: 'Host filesystem access (`std.sys.Fs`).',
  Net: 'Host networking/sockets (`std.sys.Net`, `std.sys.Dns`).',
  Process: 'Spawning child processes (`std.sys.Process`).',
  Env: 'Environment variables and CLI args (`std.sys.Env`, `std.os.args`).',
  Stdio: 'Standard input/output/error (`std.sys.Stdio`).',
  Tty: 'Terminal control (`std.sys.Tty`).',
  Clock: 'Wall clock, time zone, and sleeping (`std.sys.Clock`).',
  Random: 'Host randomness (`std.sys.Random`).',
  Db: 'Database capability.',
  Scheduler: 'Concurrent task scheduler (`std.tasks.Tasks`).',
};

const MARKS: Record<string, string> = {
  Test: 'Marks a batch as test code (skipped by normal builds).',
  Leaf: 'Marks a batch as a leaf unit with no downstream dependents.',
};

const FIELD_DOCS = new Map<string, string>([
  ...PACKAGE_FIELDS.map((f) => [f.label, f.doc] as [string, string]),
  ...WORKSPACE_FIELDS.map((f) => [f.label, f.doc] as [string, string]),
  ...CONSTRUCTORS.map((c) => [c.label, c.doc] as [string, string]),
  ['source', 'Dependency source: `.Blood`, `.Path { path }`, or `.Git { url, tag | branch | rev, path? }`.'],
  ['via', 'Chain of dependency names from a direct dep to the transitive target.'],
  ['allow_ffi', 'Allow C FFI calls inside the dependency or grant chain.'],
  ['allow_callbacks', 'Allow C callbacks exported from the dependency or grant chain.'],
  ['include', 'Glob patterns included in this batch.'],
  ['exclude', 'Glob patterns excluded from this batch.'],
  ['marks', 'Batch markers (`.Test`, `.Leaf`).'],
  ['icon', 'Package-relative `.ico` file for Windows executables (<=64 images, 4 MiB).'],
]);

interface ParsedDepEntry {
  name: string;
  section: 'deps' | 'test_deps';
  line: number;
}

function parseDepEntries(document: vscode.TextDocument): ParsedDepEntry[] {
  const deps: ParsedDepEntry[] = [];
  let section: 'deps' | 'test_deps' | undefined;
  let bracketDepth = 0;

  for (let i = 0; i < document.lineCount; i++) {
    const raw = document.lineAt(i).text.replace(/\/\/.*$/, '');
    const trimmed = raw.trim();

    if (!section) {
      const m = trimmed.match(/^(deps|test_deps)\s*:\s*\[/);
      if (m) {
        section = m[1] as 'deps' | 'test_deps';
        bracketDepth = (raw.match(/\[/g)?.length ?? 0) - (raw.match(/\]/g)?.length ?? 0);
        const inlineDep = raw.match(/\bDep\s*\{[^}]*\bname\s*:\s*"([^"]+)"/);
        if (inlineDep) deps.push({ name: inlineDep[1], section, line: i });
        if (bracketDepth <= 0) section = undefined;
      }
      continue;
    }

    const depMatch = raw.match(/\bname\s*:\s*"([^"]+)"/);
    if (depMatch) {
      deps.push({ name: depMatch[1], section, line: i });
    }

    bracketDepth += (raw.match(/\[/g)?.length ?? 0) - (raw.match(/\]/g)?.length ?? 0);
    if (bracketDepth <= 0) section = undefined;
  }

  return deps;
}

function validateManifest(document: vscode.TextDocument, collection: vscode.DiagnosticCollection): void {
  const base = path.basename(document.uri.fsPath);
  if (base !== 'package.blood' && base !== 'workspace.blood') return;

  const text = document.getText();
  const diags: vscode.Diagnostic[] = [];

  if (base === 'package.blood' && !/\bname\s*:\s*"[^"]+"/.test(text)) {
    diags.push(
      new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, Math.max(1, document.lineAt(0).text.length)),
        'Package manifest is missing required field `name: "..."`.',
        vscode.DiagnosticSeverity.Error,
      ),
    );
  }
  if (base === 'workspace.blood' && !/\bmembers\s*:\s*\[/.test(text)) {
    diags.push(
      new vscode.Diagnostic(
        new vscode.Range(0, 0, 0, Math.max(1, document.lineAt(0).text.length)),
        'Workspace manifest is missing required field `members: [...]`.',
        vscode.DiagnosticSeverity.Error,
      ),
    );
  }

  // Flag deps present in both `deps` and `test_deps`
  const entries = parseDepEntries(document);
  const prod = new Set(entries.filter((e) => e.section === 'deps').map((e) => e.name));
  for (const e of entries) {
    if (e.section === 'test_deps' && prod.has(e.name)) {
      const lineText = document.lineAt(e.line).text;
      diags.push(
        new vscode.Diagnostic(
          new vscode.Range(e.line, 0, e.line, lineText.length),
          `\`${e.name}\` cannot appear in both \`deps\` and \`test_deps\`.`,
          vscode.DiagnosticSeverity.Error,
        ),
      );
    }
  }

  // Validate capability variant names inside `caps: [...]` / `test_caps: [...]`
  for (let i = 0; i < document.lineCount; i++) {
    const line = document.lineAt(i).text.replace(/\/\/.*$/, '');
    const capsMatch = line.match(/\b(?:test_)?caps\s*:\s*\[([^\]]*)\]/);
    if (!capsMatch) continue;
    const capRegex = /\.([A-Z][a-zA-Z0-9_]*)/g;
    let cm: RegExpExecArray | null;
    while ((cm = capRegex.exec(capsMatch[1])) !== null) {
      if (!(cm[1] in CAPABILITIES)) {
        const col = line.indexOf(`.${cm[1]}`);
        diags.push(
          new vscode.Diagnostic(
            new vscode.Range(i, Math.max(0, col), i, Math.max(1, col + cm[1].length + 1)),
            `Unknown capability \`.${cm[1]}\`. Valid: ${Object.keys(CAPABILITIES).map((c) => `.${c}`).join(', ')}.`,
            vscode.DiagnosticSeverity.Warning,
          ),
        );
      }
    }
  }

  collection.set(document.uri, diags);
}

export function registerBloodPackageSupport(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const infoCache = new Map<string, string>();
  const diagCollection = vscode.languages.createDiagnosticCollection('blood-manifest');
  const catalogCache: { loaded: boolean; items: Array<{ name: string; doc: string }> } = {
    loaded: false,
    items: [],
  };

  const fetchDepSummary = async (depName: string, cwd: string): Promise<string | undefined> => {
    if (infoCache.has(depName)) return infoCache.get(depName);
    const binary = resolveBloodBinary();
    if (!binary) return undefined;
    const res = await runBlood(binary, ['pkg', 'info', '--json', depName], cwd);
    if (res.exitCode !== 0 || !res.stdout.trim()) return undefined;
    try {
      const parsed = JSON.parse(res.stdout) as { version?: string; description?: string; latest?: string };
      const summary = [
        parsed.latest ? `latest ${parsed.latest}` : parsed.version ? `v${parsed.version}` : '',
        parsed.description ?? '',
      ]
        .filter(Boolean)
        .join(' — ');
      if (summary) {
        infoCache.set(depName, summary);
        return summary;
      }
    } catch {
      const firstLine = res.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (firstLine) {
        infoCache.set(depName, firstLine);
        return firstLine;
      }
    }
    return undefined;
  };

  const loadCatalog = async (cwd: string) => {
    if (catalogCache.loaded) return;
    catalogCache.loaded = true;
    const binary = resolveBloodBinary();
    if (!binary) return;
    const res = await runBlood(binary, ['pkg', 'search', '--json'], cwd);
    if (!res.stdout.trim()) return;
    try {
      const parsed = JSON.parse(res.stdout) as
        | Array<{ name?: string; description?: string }>
        | { packages?: Array<{ name?: string; description?: string }> };
      const list = Array.isArray(parsed) ? parsed : parsed.packages ?? [];
      catalogCache.items = list
        .filter((p): p is { name: string; description?: string } => Boolean(p.name))
        .map((p) => ({ name: p.name, doc: p.description ?? 'First-party Blood package' }));
    } catch {
      // ignore catalog parse errors
    }
  };

  const selector: vscode.DocumentSelector = { scheme: 'file', pattern: '**/{package,workspace}.blood' };

  const completions = vscode.languages.registerCompletionItemProvider(
    selector,
    {
      async provideCompletionItems(document, position) {
        const base = path.basename(document.uri.fsPath);
        const linePrefix = document.lineAt(position).text.slice(0, position.character);

        // Dot variants: source (`.Blood`, `.Path`, `.Git`), caps (`.Fs`, `.Net`, ...), marks (`.Test`, `.Leaf`)
        if (/\.$/.test(linePrefix) || /\.[A-Za-z]*$/.test(linePrefix)) {
          if (/\bsource\s*:\s*\.[A-Za-z]*$/.test(linePrefix)) {
            return SOURCES.map((s) => {
              const ci = new vscode.CompletionItem(s.name, vscode.CompletionItemKind.EnumMember);
              ci.insertText = new vscode.SnippetString(s.snippet);
              ci.documentation = new vscode.MarkdownString(s.doc);
              return ci;
            });
          }
          if (/\b(?:test_)?caps\s*:\s*\[[^\]]*\.[A-Za-z]*$/.test(linePrefix)) {
            return Object.entries(CAPABILITIES).map(([name, doc]) => {
              const ci = new vscode.CompletionItem(name, vscode.CompletionItemKind.EnumMember);
              ci.documentation = new vscode.MarkdownString(doc);
              return ci;
            });
          }
          if (/\bmarks\s*:\s*\[[^\]]*\.[A-Za-z]*$/.test(linePrefix)) {
            return Object.entries(MARKS).map(([name, doc]) => {
              const ci = new vscode.CompletionItem(name, vscode.CompletionItemKind.EnumMember);
              ci.documentation = new vscode.MarkdownString(doc);
              return ci;
            });
          }
          return [
            ...SOURCES.map((s) => {
              const ci = new vscode.CompletionItem(s.name, vscode.CompletionItemKind.EnumMember);
              ci.insertText = new vscode.SnippetString(s.snippet);
              ci.documentation = new vscode.MarkdownString(s.doc);
              return ci;
            }),
            ...Object.entries(CAPABILITIES).map(([name, doc]) => {
              const ci = new vscode.CompletionItem(name, vscode.CompletionItemKind.EnumMember);
              ci.documentation = new vscode.MarkdownString(doc);
              return ci;
            }),
          ];
        }

        // Offline first-party catalog completions inside `name: "..."`
        if (base === 'package.blood' && /\bname\s*:\s*"[^"]*$/.test(linePrefix)) {
          const root = findBloodRoot(document.uri.fsPath) ?? path.dirname(document.uri.fsPath);
          await loadCatalog(root);
          return catalogCache.items.map((pkg) => {
            const ci = new vscode.CompletionItem(pkg.name, vscode.CompletionItemKind.Module);
            ci.detail = 'First-party Blood package';
            ci.documentation = new vscode.MarkdownString(pkg.doc);
            return ci;
          });
        }

        const fields = base === 'workspace.blood' ? WORKSPACE_FIELDS : PACKAGE_FIELDS;
        return [
          ...fields.map((f) => {
            const item = new vscode.CompletionItem(f.label, vscode.CompletionItemKind.Property);
            item.insertText = new vscode.SnippetString(f.snippet);
            item.documentation = new vscode.MarkdownString(f.doc);
            return item;
          }),
          ...CONSTRUCTORS.map((c) => {
            const item = new vscode.CompletionItem(c.label, vscode.CompletionItemKind.Struct);
            item.insertText = new vscode.SnippetString(c.snippet);
            item.documentation = new vscode.MarkdownString(c.doc);
            return item;
          }),
        ];
      },
    },
    '.',
    '"',
  );

  const lensProvider = vscode.languages.registerCodeLensProvider(
    { scheme: 'file', pattern: '**/package.blood' },
    {
      async provideCodeLenses(document) {
        const deps = parseDepEntries(document);
        if (deps.length === 0) return [];
        const cwd = path.dirname(document.uri.fsPath);
        const lenses: vscode.CodeLens[] = [];

        for (const dep of deps) {
          const summary = await fetchDepSummary(dep.name, cwd);
          const range = new vscode.Range(dep.line, 0, dep.line, 0);
          lenses.push(
            new vscode.CodeLens(range, {
              title: summary ? `${dep.name} (${summary})` : `${dep.name} — inspect`,
              command: 'blood.pkgInfo',
              arguments: [dep.name],
            }),
          );
          lenses.push(
            new vscode.CodeLens(range, {
              title: '↑ Update',
              command: 'blood.pkgUpdate',
            }),
          );
        }
        return lenses;
      },
    },
  );

  const hoverProvider = vscode.languages.registerHoverProvider(selector, {
    async provideHover(document, position) {
      const dotRange = document.getWordRangeAtPosition(position, /\.[A-Z][a-zA-Z0-9_]*/);
      if (dotRange) {
        const name = document.getText(dotRange).slice(1);
        const capDoc = CAPABILITIES[name] ?? MARKS[name];
        const srcDoc = SOURCES.find((s) => s.name === name)?.doc;
        const doc = capDoc ?? srcDoc;
        if (doc) return new vscode.Hover(new vscode.MarkdownString(`**\`.${name}\`** — ${doc}`), dotRange);
      }

      const wordRange = document.getWordRangeAtPosition(position, /[a-zA-Z_][a-zA-Z0-9_]*/);
      if (wordRange) {
        const word = document.getText(wordRange);
        const fieldDoc = FIELD_DOCS.get(word);
        if (fieldDoc) return new vscode.Hover(new vscode.MarkdownString(`**\`${word}\`** — ${fieldDoc}`), wordRange);
      }

      const dep = parseDepEntries(document).find((d) => d.line === position.line);
      if (dep) {
        const summary = await fetchDepSummary(dep.name, path.dirname(document.uri.fsPath));
        const md = new vscode.MarkdownString(`**${dep.name}** (${dep.section})`);
        if (summary) md.appendMarkdown(`\n\n${summary}`);
        return new vscode.Hover(md);
      }
      return undefined;
    },
  });

  const runPkg = async (args: string[]) => {
    const binary = resolveBloodBinary();
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const root =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!binary || !root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }
    outputChannel.show(true);
    outputChannel.appendLine(`\n$ blood pkg ${args.join(' ')}`);
    const res = await runBlood(binary, ['pkg', ...args], root);
    if (res.stdout.trim()) outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) outputChannel.appendLine(res.stderr.trimEnd());
    infoCache.clear();
  };

  for (const doc of vscode.workspace.textDocuments) validateManifest(doc, diagCollection);

  return [
    diagCollection,
    completions,
    lensProvider,
    hoverProvider,
    vscode.workspace.onDidOpenTextDocument((doc) => validateManifest(doc, diagCollection)),
    vscode.workspace.onDidChangeTextDocument((e) => validateManifest(e.document, diagCollection)),
    vscode.workspace.onDidSaveTextDocument((doc) => validateManifest(doc, diagCollection)),
    vscode.commands.registerCommand('blood.pkgAdd', async () => {
      const pkg = await vscode.window.showInputBox({
        prompt: 'Blood package name (e.g. http, regex, or verify)',
        placeHolder: 'package-name',
      });
      if (pkg?.trim()) await runPkg(['add', pkg.trim()]);
    }),
    vscode.commands.registerCommand('blood.pkgUpdate', () => runPkg(['update'])),
    vscode.commands.registerCommand('blood.pkgInfo', async (pkgArg?: string) => {
      const pkg = pkgArg?.trim() || await vscode.window.showInputBox({
        prompt: 'Package name to inspect (leave blank for current package)',
      });
      await runPkg(pkg?.trim() ? ['info', pkg.trim()] : ['info']);
    }),
  ];
}
