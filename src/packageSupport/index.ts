import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

const PACKAGE_FIELDS: Array<{ label: string; snippet: string; doc: string }> = [
  { label: 'name', snippet: 'name: "${1:my_pkg}"', doc: 'Package name.' },
  { label: 'version', snippet: 'version: "${1:0.1.0}"', doc: 'Semantic package version.' },
  { label: 'entry', snippet: 'entry: "${1:my_pkg.main}"', doc: 'Entry function (`namespace.fn`).' },
  { label: 'deps', snippet: 'deps: {\n    ${1:pkg}: "${2:^0.1.0}"\n}', doc: 'Package dependencies.' },
];

const WORKSPACE_FIELDS: Array<{ label: string; snippet: string; doc: string }> = [
  { label: 'members', snippet: 'members: [\n    "${1:pkg_a}"\n]', doc: 'Workspace member package directories.' },
];

interface ParsedDepLine {
  name: string;
  version: string;
  line: number;
}

function parseDepsFromManifest(document: vscode.TextDocument): ParsedDepLine[] {
  const deps: ParsedDepLine[] = [];
  let inDeps = false;
  let depth = 0;

  for (let i = 0; i < document.lineCount; i++) {
    const raw = document.lineAt(i).text;
    const trimmed = raw.trim();
    if (!inDeps && /^deps\s*:\s*\{/.test(trimmed)) {
      inDeps = true;
      depth = (trimmed.match(/\{/g)?.length ?? 0) - (trimmed.match(/\}/g)?.length ?? 0);
      continue;
    }
    if (!inDeps) continue;

    depth += (trimmed.match(/\{/g)?.length ?? 0) - (trimmed.match(/\}/g)?.length ?? 0);
    if (depth <= 0) {
      inDeps = false;
      continue;
    }

    const m = trimmed.match(/^([a-zA-Z0-9_/-]+)\s*:\s*"([^"]+)"/);
    if (m) {
      deps.push({ name: m[1], version: m[2], line: i });
    }
  }
  return deps;
}

export function registerBloodPackageSupport(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const infoCache = new Map<string, string>();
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
      const firstLine = res.stdout.trim().split('\n')[0]?.trim();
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
      const parsed = JSON.parse(res.stdout) as Array<{ name?: string; description?: string }> | { packages?: Array<{ name?: string; description?: string }> };
      const list = Array.isArray(parsed) ? parsed : parsed.packages ?? [];
      catalogCache.items = list
        .filter((p): p is { name: string; description?: string } => Boolean(p.name))
        .map((p) => ({ name: p.name, doc: p.description ?? 'First-party Blood package' }));
    } catch {
      // ignore catalog parse errors
    }
  };

  const completions = vscode.languages.registerCompletionItemProvider(
    { scheme: 'file', pattern: '**/{package,workspace}.blood' },
    {
      async provideCompletionItems(document, position) {
        const base = path.basename(document.uri.fsPath);
        const fields = base === 'workspace.blood' ? WORKSPACE_FIELDS : PACKAGE_FIELDS;
        const items = fields.map((f) => {
          const item = new vscode.CompletionItem(f.label, vscode.CompletionItemKind.Property);
          item.insertText = new vscode.SnippetString(f.snippet);
          item.documentation = new vscode.MarkdownString(f.doc);
          return item;
        });

        if (base === 'package.blood') {
          const root = findBloodRoot(document.uri.fsPath) ?? path.dirname(document.uri.fsPath);
          await loadCatalog(root);
          const before = document.lineAt(position).text.slice(0, position.character);
          if (before.trim().length > 0) {
            for (const pkg of catalogCache.items) {
              const ci = new vscode.CompletionItem(pkg.name, vscode.CompletionItemKind.Module);
              ci.detail = 'Blood catalog package';
              ci.documentation = new vscode.MarkdownString(pkg.doc);
              items.push(ci);
            }
          }
        }
        return items;
      },
    },
  );

  const lensProvider = vscode.languages.registerCodeLensProvider(
    { scheme: 'file', pattern: '**/package.blood' },
    {
      async provideCodeLenses(document) {
        const deps = parseDepsFromManifest(document);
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

  const hoverProvider = vscode.languages.registerHoverProvider(
    { scheme: 'file', pattern: '**/package.blood' },
    {
      async provideHover(document, position) {
        const deps = parseDepsFromManifest(document);
        const dep = deps.find((d) => d.line === position.line);
        if (!dep) return undefined;
        const summary = await fetchDepSummary(dep.name, path.dirname(document.uri.fsPath));
        const md = new vscode.MarkdownString();
        md.appendMarkdown(`**${dep.name}** \`${dep.version}\``);
        if (summary) md.appendMarkdown(`\n\n${summary}`);
        md.appendMarkdown(`\n\nRun **Blood: Update Dependencies** to update.`);
        return new vscode.Hover(md);
      },
    },
  );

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

  return [
    completions,
    lensProvider,
    hoverProvider,
    vscode.commands.registerCommand('blood.pkgAdd', async () => {
      const pkg = await vscode.window.showInputBox({
        prompt: 'Blood package name (e.g. json or pkg/ui)',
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
