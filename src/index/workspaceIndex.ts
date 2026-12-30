import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';
import { scanBloodSource } from './localScanner.js';
import { parseShowMembers } from './showParser.js';

export interface BloodSymbol {
  name: string;
  file: string;
  module: string;
  kind: string;
  visibility: string;
  sig: string;
  doc?: string;
  callers?: number;
  callees?: number;
  params: string[];
  returnType?: string;
  needs?: string;
  fails?: string;
  snippet?: string;
  isStd: boolean;
}

interface BloodMapEntry {
  name: string;
  file?: string;
  module?: string;
  kind?: string;
  visibility?: string;
  sig?: string;
  doc?: string;
  callers?: number;
  callees?: number;
}

interface BloodMapJson {
  outline?: BloodMapEntry[];
  sigs?: BloodMapEntry[];
}

interface BloodShowItem {
  name: string;
  file?: string;
  text?: string;
}

interface BloodShowJson {
  ok?: boolean;
  items?: BloodShowItem[];
  name?: string;
  file?: string;
  text?: string;
}

export interface PrefixChild {
  label: string;
  fullName: string;
  isNamespace: boolean;
  symbol?: BloodSymbol;
}

function parseSignature(sig: string): {
  params: string[];
  returnType?: string;
  needs?: string;
  fails?: string;
} {
  const params: string[] = [];
  const openIdx = sig.indexOf('(');
  let closeIdx = -1;
  if (openIdx !== -1) {
    let depth = 0;
    for (let i = openIdx; i < sig.length; i++) {
      const ch = sig[i];
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx > openIdx + 1) {
      const inside = sig.slice(openIdx + 1, closeIdx);
      let cur = '';
      let pDepth = 0;
      for (const ch of inside) {
        if (ch === '(' || ch === '<' || ch === '[' || ch === '{') pDepth++;
        else if (ch === ')' || ch === '>' || ch === ']' || ch === '}') pDepth--;
        if (ch === ',' && pDepth === 0) {
          const trimmed = cur.trim();
          if (trimmed) params.push(trimmed);
          cur = '';
        } else {
          cur += ch;
        }
      }
      const last = cur.trim();
      if (last) params.push(last);
    }
  }

  const tail = closeIdx !== -1 ? sig.slice(closeIdx + 1) : sig;
  const retMatch = tail.match(/->\s*(.+?)(?=\s+(?:needs|fails|requires|ensures)\b|$)/);
  const needsMatch = tail.match(/\bneeds\s*\{([^}]*)\}/);
  const failsMatch = tail.match(/\bfails\s*\{([^}]*)\}/);

  return {
    params,
    returnType: retMatch ? retMatch[1].trim() : undefined,
    needs: needsMatch ? needsMatch[1].trim() : undefined,
    fails: failsMatch ? failsMatch[1].trim() : undefined,
  };
}

function isNoisyImplName(fullName: string): boolean {
  const last = fullName.split('.').pop() ?? fullName;
  return /^(Eq|Ord|Hash|Show|Default|From|Into|Display|Debug)_for_/.test(last);
}

function toSymbol(entry: BloodMapEntry, isStd: boolean): BloodSymbol {
  const sig = entry.sig ?? entry.name;
  const parsed = parseSignature(sig);
  return {
    name: entry.name,
    file: entry.file ?? '',
    module: entry.module ?? '',
    kind: entry.kind ?? 'fn',
    visibility: entry.visibility ?? 'pub',
    sig,
    doc: entry.doc,
    callers: entry.callers,
    callees: entry.callees,
    params: parsed.params,
    returnType: parsed.returnType,
    needs: parsed.needs,
    fails: parsed.fails,
    isStd,
  };
}

function collectBloodFiles(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'target' || entry.name === 'dist') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectBloodFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith('.blood') && entry.name !== 'package.blood' && entry.name !== 'workspace.blood') {
      out.push(full);
    }
  }
  return out;
}

export class BloodWorkspaceIndex {
  private readonly outputChannel: vscode.OutputChannel;
  private readonly cacheDir: string | undefined;
  /** Compiler-resolved symbols from `blood map` + `blood show`. */
  private mapWorkspaceSymbols = new Map<string, BloodSymbol>();
  /** Instant live symbols scanned from disk + open unsaved `.blood` buffers. */
  private liveWorkspaceSymbols = new Map<string, BloodSymbol>();
  private stdSymbols = new Map<string, BloodSymbol>();
  private expandedSymbols = new Set<string>();
  private prefixChildren = new Map<string, Map<string, PrefixChild>>();
  private workspaceRoot: string | undefined;
  private stdLoaded = false;
  private stdLoading: Promise<void> | undefined;
  private workspaceRefreshing: Promise<void> | undefined;
  private readonly onDidUpdateEmitter = new vscode.EventEmitter<void>();
  public readonly onDidUpdate = this.onDidUpdateEmitter.event;

  constructor(outputChannel: vscode.OutputChannel, cacheDir?: string) {
    this.outputChannel = outputChannel;
    this.cacheDir = cacheDir;
  }

  public getRoot(hintPath?: string): string | undefined {
    if (hintPath) {
      const fromHint = findBloodRoot(hintPath);
      if (fromHint) {
        this.workspaceRoot = fromHint;
        return fromHint;
      }
    }
    if (this.workspaceRoot) {
      return this.workspaceRoot;
    }
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    if (active) {
      const root = findBloodRoot(active);
      if (root) {
        this.workspaceRoot = root;
        return root;
      }
    }
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const root = findBloodRoot(folder.uri.fsPath);
      if (root) {
        this.workspaceRoot = root;
        return root;
      }
    }
    return undefined;
  }

  /**
   * Synchronously scans all `.blood` files under the package root plus any open
   * unsaved `.blood` editors so workspace namespaces and methods appear immediately.
   */
  public scanLocalWorkspace(hintPath?: string): void {
    const root = this.getRoot(hintPath);
    const searchDirs = new Set<string>();
    if (root) {
      searchDirs.add(root);
    } else {
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        searchDirs.add(folder.uri.fsPath);
      }
      if (hintPath && fs.existsSync(hintPath)) {
        searchDirs.add(fs.statSync(hintPath).isDirectory() ? hintPath : path.dirname(hintPath));
      }
    }

    const openDocs = new Map<string, vscode.TextDocument>();
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.languageId === 'blood' && doc.uri.scheme === 'file') {
        openDocs.set(doc.uri.fsPath, doc);
      }
    }

    const files = new Set<string>();
    for (const dir of searchDirs) {
      for (const f of collectBloodFiles(dir)) {
        files.add(f);
      }
    }
    for (const f of openDocs.keys()) {
      files.add(f);
    }

    const next = new Map<string, BloodSymbol>();
    for (const absFile of files) {
      const openDoc = openDocs.get(absFile);
      let source: string;
      if (openDoc) {
        source = openDoc.getText();
      } else {
        try {
          source = fs.readFileSync(absFile, 'utf8');
        } catch {
          continue;
        }
      }

      const relFile = root
        ? path.relative(root, absFile).replaceAll(path.sep, '/')
        : path.basename(absFile);

      for (const sym of scanBloodSource(source, relFile)) {
        next.set(sym.name, {
          name: sym.name,
          file: sym.file,
          module: path.dirname(relFile) === '.' ? '.' : path.dirname(relFile),
          kind: sym.kind,
          visibility: sym.visibility,
          sig: sym.sig,
          doc: sym.doc,
          params: sym.params,
          returnType: sym.returnType,
          needs: sym.needs,
          fails: sym.fails,
          snippet: sym.snippet,
          isStd: false,
        });

        // Also parse fields/variants/ops directly for live workspace types & services
        if (sym.kind === 'service' || sym.kind === 'enum' || sym.kind === 'struct') {
          const shortName = sym.name.split('.').pop() ?? sym.name;
          const declIdx = source.search(new RegExp(`\\b${sym.kind}\\s+${shortName}\\b`));
          if (declIdx !== -1) {
            const members = parseShowMembers(sym.name, sym.kind, source.slice(declIdx));
            for (const m of members) {
              next.set(m.fullName, {
                name: m.fullName,
                file: relFile,
                module: path.dirname(relFile) === '.' ? '.' : path.dirname(relFile),
                kind: m.kind,
                visibility: 'pub',
                sig: m.sig,
                doc: m.doc || undefined,
                params: m.params,
                returnType: m.returnType,
                needs: m.needs,
                fails: m.fails,
                snippet: m.snippet,
                isStd: false,
              });
            }
          }
        }
      }
    }

    this.liveWorkspaceSymbols = next;
    this.rebuildPrefixTree();
  }

  /**
   * Ensures local symbols are scanned immediately for `filePath`, and starts
   * `blood map` / `std.*` indexing if it hasn't run for this package root yet.
   */
  public async ensureWorkspaceReady(filePath: string): Promise<void> {
    const prevRoot = this.workspaceRoot;
    const root = this.getRoot(filePath);
    if (this.liveWorkspaceSymbols.size === 0 || (root && root !== prevRoot)) {
      this.scanLocalWorkspace(filePath);
    }
    if (root && (this.mapWorkspaceSymbols.size === 0 || root !== prevRoot)) {
      if (!this.workspaceRefreshing) {
        await this.refreshWorkspace(filePath);
      }
    }
    if (this.stdLoading) {
      await this.stdLoading;
    }
  }

  public async refreshWorkspace(hintPath?: string): Promise<void> {
    // Always update instant live local symbols first (zero subprocess delay!)
    this.scanLocalWorkspace(hintPath);

    const binary = resolveBloodBinary();
    const root = this.getRoot(hintPath);
    if (!binary || !root) {
      this.outputChannel.appendLine(
        `[blood-index] no package.blood found yet (live scan: ${this.liveWorkspaceSymbols.size} symbols)`,
      );
      this.onDidUpdateEmitter.fire();
      return;
    }

    if (this.workspaceRefreshing) {
      return this.workspaceRefreshing;
    }

    const run = async () => {
      const result = await runBlood(binary, ['map', '--outline', '--sig', '--docs', '--json'], root);
      if (result.exitCode !== 0 && !result.stdout.trim()) {
        this.outputChannel.appendLine(`[blood-index] map failed in ${root}: ${result.stderr.trim()}`);
        return;
      }

      try {
        const parsed = JSON.parse(result.stdout) as BloodMapJson;
        const next = new Map<string, BloodSymbol>();
        for (const entry of parsed.outline ?? []) {
          if (!entry.name) continue;
          next.set(entry.name, toSymbol(entry, false));
        }
        for (const entry of parsed.sigs ?? []) {
          if (!entry.name) continue;
          const existing = next.get(entry.name);
          if (existing) {
            if (entry.sig) {
              const detail = parseSignature(entry.sig);
              existing.sig = entry.sig;
              existing.params = detail.params;
              existing.returnType = detail.returnType;
              existing.needs = detail.needs;
              existing.fails = detail.fails;
            }
            if (entry.doc) existing.doc = entry.doc;
          } else {
            next.set(entry.name, toSymbol(entry, false));
          }
        }

        const toExpand = Array.from(next.values())
          .filter((s) => s.kind === 'service' || s.kind === 'struct' || s.kind === 'enum')
          .map((s) => s.name);

        this.mapWorkspaceSymbols = next;
        if (toExpand.length > 0) {
          await this.expandBatch(binary, root, toExpand, false);
        }
        this.rebuildPrefixTree();
        this.outputChannel.appendLine(
          `[blood-index] workspace ${path.basename(root)}: ${this.getWorkspaceSymbols().length} symbols, namespaces: [${this.getRootNamespaces().filter((n) => n !== 'std').join(', ')}]`,
        );
        this.onDidUpdateEmitter.fire();
      } catch (err) {
        this.outputChannel.appendLine(
          `[blood-index] failed to parse map JSON: ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      if (!this.stdLoaded && !this.stdLoading) {
        this.stdLoading = this.loadStdlib(binary, root).finally(() => {
          this.stdLoading = undefined;
        });
      }
    };

    this.workspaceRefreshing = run().finally(() => {
      this.workspaceRefreshing = undefined;
    });
    return this.workspaceRefreshing;
  }

  private async loadStdlib(binary: string, root: string): Promise<void> {
    const start = Date.now();
    const versionRes = await runBlood(binary, ['-V'], root);
    const compilerVersion = versionRes.stdout.trim() || 'unknown';
    const cacheFile = this.cacheDir ? path.join(this.cacheDir, 'std-cache.json') : undefined;

    // Try persistent cache keyed by `blood -V`
    if (cacheFile && fs.existsSync(cacheFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as {
          version?: string;
          symbols?: BloodSymbol[];
          expanded?: string[];
        };
        if (raw.version === compilerVersion && Array.isArray(raw.symbols) && raw.symbols.length > 0) {
          const next = new Map<string, BloodSymbol>();
          for (const s of raw.symbols) next.set(s.name, s);
          this.stdSymbols = next;
          for (const e of raw.expanded ?? []) this.expandedSymbols.add(e);
          this.stdLoaded = true;
          this.rebuildPrefixTree();
          this.outputChannel.appendLine(
            `[blood-index] loaded ${next.size} std symbols from cache (${compilerVersion}) in ${Date.now() - start}ms`,
          );
          this.onDidUpdateEmitter.fire();
          return;
        }
      } catch {
        // fall through to fresh index
      }
    }

    const result = await runBlood(binary, ['map', '--sig', '--json', 'std.*'], root);
    if (result.exitCode !== 0 || !result.stdout.trim()) {
      this.outputChannel.appendLine(`[blood-index] std.* map failed: ${result.stderr.trim()}`);
      return;
    }

    try {
      const parsed = JSON.parse(result.stdout) as BloodMapJson;
      const next = new Map<string, BloodSymbol>();
      const services: string[] = [];
      for (const entry of parsed.sigs ?? []) {
        if (!entry.name || isNoisyImplName(entry.name)) continue;
        next.set(entry.name, toSymbol(entry, true));
        if (entry.kind === 'service') {
          services.push(entry.name);
        }
      }
      this.stdSymbols = next;

      // Expand ALL std services in one batched `blood show --json` call (~75ms for 53 services!)
      const expandedOps = await this.expandBatch(binary, root, services, true);
      this.stdLoaded = true;
      this.rebuildPrefixTree();
      this.outputChannel.appendLine(
        `[blood-index] indexed ${this.stdSymbols.size} std symbols (${services.length} services, ${expandedOps} service ops) in ${Date.now() - start}ms`,
      );
      this.onDidUpdateEmitter.fire();

      // Persist cache to globalStorageUri for instant future startups
      if (cacheFile && this.cacheDir) {
        try {
          fs.mkdirSync(this.cacheDir, { recursive: true });
          const payload = {
            version: compilerVersion,
            symbols: Array.from(this.stdSymbols.values()),
            expanded: Array.from(this.expandedSymbols).filter((n) => n.startsWith('std.')),
          };
          fs.writeFileSync(cacheFile, JSON.stringify(payload), 'utf8');
        } catch {
          // ignore cache write failure
        }
      }
    } catch (err) {
      this.outputChannel.appendLine(
        `[blood-index] failed to parse std.* JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async expandBatch(
    binary: string,
    root: string,
    names: string[],
    isStd: boolean,
  ): Promise<number> {
    if (names.length === 0) return 0;
    const result = await runBlood(binary, ['show', '--json', ...names], root);
    if (!result.stdout.trim()) return 0;

    let added = 0;
    try {
      const parsed = JSON.parse(result.stdout) as BloodShowJson;
      const items: BloodShowItem[] = parsed.items ?? (parsed.name && parsed.text ? [{ name: parsed.name, file: parsed.file, text: parsed.text }] : []);
      const targetMap = isStd ? this.stdSymbols : this.mapWorkspaceSymbols;

      for (const item of items) {
        if (!item.name || !item.text) continue;
        const parentSym = targetMap.get(item.name);
        if (!parentSym) continue;
        this.expandedSymbols.add(item.name);

        const members = parseShowMembers(item.name, parentSym.kind, item.text);
        for (const m of members) {
          if (targetMap.has(m.fullName)) continue;
          targetMap.set(m.fullName, {
            name: m.fullName,
            file: item.file ?? parentSym.file,
            module: parentSym.module,
            kind: m.kind,
            visibility: 'pub',
            sig: m.sig,
            doc: m.doc || undefined,
            params: m.params,
            returnType: m.returnType,
            needs: m.needs,
            fails: m.fails,
            snippet: m.snippet,
            isStd,
          });
          added++;
        }
      }
    } catch (err) {
      this.outputChannel.appendLine(
        `[blood-index] failed to parse show JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return added;
  }

  public async ensureExpanded(fullName: string): Promise<void> {
    if (this.expandedSymbols.has(fullName)) return;
    if (this.stdLoading && fullName.startsWith('std.')) {
      await this.stdLoading;
    }
    if (this.expandedSymbols.has(fullName)) return;

    const sym = this.getSymbol(fullName);
    if (!sym || (sym.kind !== 'service' && sym.kind !== 'enum' && sym.kind !== 'struct')) {
      return;
    }

    const binary = resolveBloodBinary();
    const root = this.getRoot();
    if (!binary || !root) return;

    const added = await this.expandBatch(binary, root, [fullName], sym.isStd);
    if (added > 0) {
      this.rebuildPrefixTree();
      this.onDidUpdateEmitter.fire();
    }
  }

  private getMergedWorkspaceMap(): Map<string, BloodSymbol> {
    const merged = new Map<string, BloodSymbol>();
    for (const [k, v] of this.mapWorkspaceSymbols) {
      merged.set(k, v);
    }
    // Live local scan overrides signatures/adds newly typed symbols even before save!
    for (const [k, live] of this.liveWorkspaceSymbols) {
      const existing = merged.get(k);
      if (!existing) {
        merged.set(k, live);
      } else {
        merged.set(k, {
          ...existing,
          sig: live.sig || existing.sig,
          doc: live.doc ?? existing.doc,
          params: live.params,
          returnType: live.returnType,
          needs: live.needs,
          fails: live.fails,
          snippet: live.snippet ?? existing.snippet,
        });
      }
    }
    return merged;
  }

  private rebuildPrefixTree(): void {
    const tree = new Map<string, Map<string, PrefixChild>>();
    const addChild = (parent: string, label: string, fullName: string, symbol?: BloodSymbol) => {
      let bucket = tree.get(parent);
      if (!bucket) {
        bucket = new Map();
        tree.set(parent, bucket);
      }
      const existing = bucket.get(label);
      if (!existing) {
        bucket.set(label, {
          label,
          fullName,
          isNamespace: !symbol,
          symbol,
        });
      } else if (symbol && !existing.symbol) {
        existing.symbol = symbol;
        existing.isNamespace = false;
      }
    };

    const insert = (sym: BloodSymbol) => {
      const parts = sym.name.split('.');
      for (let i = 0; i < parts.length; i++) {
        const parent = parts.slice(0, i).join('.');
        const label = parts[i];
        const fullName = parts.slice(0, i + 1).join('.');
        addChild(parent, label, fullName, i === parts.length - 1 ? sym : undefined);
      }
    };

    for (const sym of this.getMergedWorkspaceMap().values()) insert(sym);
    for (const sym of this.stdSymbols.values()) insert(sym);
    this.prefixChildren = tree;
  }

  public getChildren(prefix: string): PrefixChild[] {
    const bucket = this.prefixChildren.get(prefix);
    if (!bucket) return [];
    return Array.from(bucket.values()).sort((a, b) => {
      if (a.isNamespace !== b.isNamespace) return a.isNamespace ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
  }

  public getSymbol(fullName: string): BloodSymbol | undefined {
    return this.getMergedWorkspaceMap().get(fullName) ?? this.stdSymbols.get(fullName);
  }

  public getWorkspaceSymbols(): BloodSymbol[] {
    return Array.from(this.getMergedWorkspaceMap().values());
  }

  public getWorkspaceSymbolsForFile(filePath: string): BloodSymbol[] {
    const base = path.basename(filePath);
    const root = this.workspaceRoot;
    const rel = root ? path.relative(root, filePath).replaceAll(path.sep, '/') : base;
    return this.getWorkspaceSymbols().filter(
      (s) => s.file === rel || s.file === base || s.file.endsWith(`/${base}`),
    );
  }

  public findMethodsForType(typeName: string): BloodSymbol[] {
    const results: BloodSymbol[] = [];
    const suffix = `.${typeName}.`;
    const prefix = `${typeName}.`;
    for (const sym of this.getWorkspaceSymbols()) {
      if (sym.kind !== 'fn') continue;
      if (sym.name.startsWith(prefix) || sym.name.includes(suffix)) {
        results.push(sym);
      }
    }
    return results;
  }

  public getRootNamespaces(): string[] {
    return this.getChildren('').map((c) => c.label);
  }

  public resolveSymbolBySuffix(name: string): BloodSymbol | undefined {
    const direct = this.getSymbol(name);
    if (direct) return direct;
    for (const sym of this.getWorkspaceSymbols()) {
      if (sym.name.endsWith(`.${name}`)) {
        return sym;
      }
    }
    return undefined;
  }

  public dispose(): void {
    this.onDidUpdateEmitter.dispose();
  }
}
