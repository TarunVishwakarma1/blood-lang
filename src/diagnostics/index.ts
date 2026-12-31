import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, isPathInside, pathsEqual, resolveBloodBinary, runBlood } from '../bloodCli.js';

function copyDirClean(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'target' || entry.name === 'dist') {
      continue;
    }
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDirClean(s, d);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

function getSpanRange(absFile: string, line: number, col: number, fallbackWidth = 1): vscode.Range {
  let lineText: string | undefined;
  const open = vscode.workspace.textDocuments.find((d) => pathsEqual(d.uri.fsPath, absFile));
  if (open && line < open.lineCount) {
    lineText = open.lineAt(line).text;
  } else {
    try {
      const content = fs.readFileSync(absFile, 'utf8').split(/\r?\n/);
      lineText = content[line];
    } catch {
      lineText = undefined;
    }
  }

  if (!lineText || col >= lineText.length) {
    return new vscode.Range(line, col, line, col + Math.max(1, fallbackWidth));
  }

  // Highlight full call expression or identifier/string token starting at `col`
  const rest = lineText.slice(col);
  if (rest.startsWith('"')) {
    const endQuote = rest.indexOf('"', 1);
    if (endQuote !== -1) return new vscode.Range(line, col, line, col + endQuote + 1);
  }
  const tokenMatch = rest.match(/^[a-zA-Z_][a-zA-Z0-9_.]*(?:\([^)]*\))?|^[0-9][0-9_.a-fA-FxXbBoO]*/);
  if (tokenMatch) {
    return new vscode.Range(line, col, line, col + Math.max(fallbackWidth, tokenMatch[0].length));
  }
  return new vscode.Range(line, col, line, col + Math.max(1, fallbackWidth));
}

interface BloodCheckJson {
  ok?: boolean;
  error?: string;
  message?: string;
  diagnostics?: string[];
}

interface BloodLintFinding {
  rule: string;
  tier?: string;
  severity: 'error' | 'warning' | 'advice' | string;
  def_name?: string;
  span?: {
    file?: string;
    byte_lo?: number;
    byte_hi?: number;
    line?: number;
    col?: number;
    snippet?: string;
  };
  message: string;
  suggestion?: string;
  fixable?: boolean;
}

interface BloodLintJson {
  findings?: BloodLintFinding[];
}

export interface DiagnosticSummary {
  errors: number;
  warnings: number;
}

export class BloodDiagnosticsManager implements vscode.Disposable {
  public readonly collection: vscode.DiagnosticCollection;
  private readonly outputChannel: vscode.OutputChannel;
  private debounceTimer: NodeJS.Timeout | undefined;
  private activeAbort: AbortController | undefined;
  private runSequence = 0;
  private readonly tempMirrors = new Map<string, string>();
  private readonly lastLintByFile = new Map<string, vscode.Diagnostic[]>();
  private readonly onDidUpdateEmitter = new vscode.EventEmitter<DiagnosticSummary>();
  public readonly onDidUpdate = this.onDidUpdateEmitter.event;
  public readonly fixableFindings = new Map<string, BloodLintFinding[]>();

  constructor(outputChannel: vscode.OutputChannel) {
    this.outputChannel = outputChannel;
    this.collection = vscode.languages.createDiagnosticCollection('blood');
  }

  public scheduleRefresh(filePath: string, delayMs = 250, liveOnly = false): void {
    const enabled = vscode.workspace
      .getConfiguration('blood')
      .get<boolean>('diagnostics.enabled', true);
    if (!enabled) {
      this.collection.clear();
      this.onDidUpdateEmitter.fire({ errors: 0, warnings: 0 });
      return;
    }

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      void this.refresh(filePath, liveOnly);
    }, delayMs);
  }

  private getOrSyncTempMirror(root: string, dirtyDocs: vscode.TextDocument[]): string | undefined {
    try {
      let tempRoot = this.tempMirrors.get(root);
      if (!tempRoot || !fs.existsSync(tempRoot)) {
        tempRoot = path.join(os.tmpdir(), `blood-live-check-${process.pid}-${this.tempMirrors.size}`);
        fs.rmSync(tempRoot, { recursive: true, force: true });
        copyDirClean(root, tempRoot);
        this.tempMirrors.set(root, tempRoot);
      }
      for (const doc of dirtyDocs) {
        const rel = path.relative(root, doc.uri.fsPath);
        const dst = path.join(tempRoot, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, doc.getText(), 'utf8');
      }
      return tempRoot;
    } catch {
      return undefined;
    }
  }

  public async refresh(filePath: string, liveOnly = false): Promise<void> {
    const binary = resolveBloodBinary();
    const root = findBloodRoot(filePath);
    if (!binary || !root) {
      return;
    }

    // Abort any still-running stale `blood check` / `blood lint` process
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    const abort = new AbortController();
    this.activeAbort = abort;

    const seq = ++this.runSequence;
    const liveEnabled = vscode.workspace
      .getConfiguration('blood')
      .get<boolean>('diagnostics.live', true);
    const dirtyBloodDocs = liveEnabled
      ? vscode.workspace.textDocuments.filter(
          (d) => d.languageId === 'blood' && d.isDirty && isPathInside(d.uri.fsPath, root),
        )
      : [];

    let checkCwd = root;
    let tempRoot: string | undefined;
    if (dirtyBloodDocs.length > 0) {
      tempRoot = this.getOrSyncTempMirror(root, dirtyBloodDocs);
      if (tempRoot) checkCwd = tempRoot;
    } else {
      // No dirty docs: sync clean saved file if mirror exists later
      const existingMirror = this.tempMirrors.get(root);
      if (existingMirror) {
        try {
          const rel = path.relative(root, filePath);
          const dst = path.join(existingMirror, rel);
          if (fs.existsSync(filePath)) {
            fs.mkdirSync(path.dirname(dst), { recursive: true });
            fs.copyFileSync(filePath, dst);
          }
        } catch { /* ignore */ }
      }
    }

    const skipLint = liveOnly && dirtyBloodDocs.length > 0;
    const [checkRes, lintRes] = await Promise.all([
      runBlood(binary, ['check', '--json', '--all-errors'], checkCwd, abort.signal),
      skipLint
        ? Promise.resolve({ exitCode: 0, stdout: '', stderr: '' })
        : runBlood(binary, ['lint', '--json'], checkCwd, abort.signal),
    ]);

    if (seq !== this.runSequence || abort.signal.aborted) {
      return;
    }

    const byFile = new Map<string, vscode.Diagnostic[]>();
    const addDiag = (absFile: string, diag: vscode.Diagnostic) => {
      let list = byFile.get(absFile);
      if (!list) {
        list = [];
        byFile.set(absFile, list);
      }
      list.push(diag);
    };

    let errors = 0;
    let warnings = 0;
    this.fixableFindings.clear();

    // Parse `blood check --json`
    if (checkRes.stdout.trim()) {
      try {
        const parsed = JSON.parse(checkRes.stdout) as BloodCheckJson;
        if (parsed.error === 'workspace_refused' && parsed.message) {
          const match = parsed.message.match(/^(.+?):\s*(\d+):(\d+):\s*(.+)$/);
          if (match) {
            let filePath = match[1].trim();
            if (tempRoot && isPathInside(filePath, tempRoot)) {
              filePath = path.join(root, path.relative(tempRoot, filePath));
            }
            const abs = path.isAbsolute(filePath) ? filePath : path.join(root, filePath);
            const line = Math.max(0, Number(match[2]) - 1);
            const col = Math.max(0, Number(match[3]) - 1);
            const diag = new vscode.Diagnostic(
              new vscode.Range(line, col, line, col + 1),
              match[4],
              vscode.DiagnosticSeverity.Error,
            );
            diag.source = 'blood check';
            diag.code = parsed.error;
            addDiag(abs, diag);
            errors++;
          }
        }

        for (const raw of parsed.diagnostics ?? []) {
          const parsedDiag = this.parseCheckDiagnostic(raw, root);
          if (parsedDiag) {
            addDiag(parsedDiag.file, parsedDiag.diagnostic);
            if (parsedDiag.diagnostic.severity === vscode.DiagnosticSeverity.Error) {
              errors++;
            } else if (parsedDiag.diagnostic.severity === vscode.DiagnosticSeverity.Warning) {
              warnings++;
            }
          }
        }
      } catch (err) {
        this.outputChannel.appendLine(
          `[blood-diag] failed to parse check JSON: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Parse `blood lint --json` (or preserve last lint findings during fast live-only edits)
    if (skipLint) {
      for (const [abs, list] of this.lastLintByFile) {
        for (const diag of list) {
          addDiag(abs, diag);
          if (diag.severity === vscode.DiagnosticSeverity.Error) errors++;
          else if (diag.severity === vscode.DiagnosticSeverity.Warning) warnings++;
        }
      }
    } else if (lintRes.stdout.trim()) {
      this.lastLintByFile.clear();
      try {
        const parsed = JSON.parse(lintRes.stdout) as BloodLintJson;
        for (const finding of parsed.findings ?? []) {
          const relFile = finding.span?.file;
          if (!relFile) continue;
          const abs = path.isAbsolute(relFile) ? relFile : path.join(root, relFile);
          const line = Math.max(0, (finding.span?.line ?? 1) - 1);
          const col = Math.max(0, (finding.span?.col ?? 1) - 1);
          const width = Math.max(1, finding.span?.snippet?.length ?? 1);

          const severity =
            finding.severity === 'error'
              ? vscode.DiagnosticSeverity.Error
              : finding.severity === 'warning'
                ? vscode.DiagnosticSeverity.Warning
                : vscode.DiagnosticSeverity.Hint;

          const message = finding.suggestion
            ? `${finding.message}\nHint: ${finding.suggestion}`
            : finding.message;

          const diag = new vscode.Diagnostic(
            new vscode.Range(line, col, line, col + width),
            message,
            severity,
          );
          diag.source = 'blood lint';
          diag.code = finding.rule;
          addDiag(abs, diag);
          const cached = this.lastLintByFile.get(abs) ?? [];
          cached.push(diag);
          this.lastLintByFile.set(abs, cached);

          if (severity === vscode.DiagnosticSeverity.Error) errors++;
          else if (severity === vscode.DiagnosticSeverity.Warning) warnings++;

          if (finding.fixable) {
            const existing = this.fixableFindings.get(abs) ?? [];
            existing.push(finding);
            this.fixableFindings.set(abs, existing);
          }
        }
      } catch (err) {
        this.outputChannel.appendLine(
          `[blood-diag] failed to parse lint JSON: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    } else {
      this.lastLintByFile.clear();
    }

    this.collection.clear();
    for (const [file, diags] of byFile) {
      this.collection.set(vscode.Uri.file(file), diags);
    }
    this.onDidUpdateEmitter.fire({ errors, warnings });
  }

  private parseCheckDiagnostic(
    raw: string,
    root: string,
  ): { file: string; diagnostic: vscode.Diagnostic } | undefined {
    const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? raw.trim();
    const headerMatch = firstLine.match(/^\[[^\]]+\]\s+(?:rejected\s+)?([a-z0-9_]+):\s*(.+?)\s+at\s+([a-zA-Z]:[\\/][^:\s]+|[^:\s]+):(\d+):(\d+)/i);
    const arrowMatch = raw.match(/-->\s+([a-zA-Z]:[\\/][^:\s]+|[^:\s]+):(\d+):(\d+)/);

    let file = '';
    let line = 0;
    let col = 0;
    let code = 'blood_error';
    let message = firstLine;

    if (headerMatch) {
      code = headerMatch[1];
      message = headerMatch[2];
      file = headerMatch[3];
      line = Math.max(0, Number(headerMatch[4]) - 1);
      col = Math.max(0, Number(headerMatch[5]) - 1);
    } else if (arrowMatch) {
      file = arrowMatch[1];
      line = Math.max(0, Number(arrowMatch[2]) - 1);
      col = Math.max(0, Number(arrowMatch[3]) - 1);
    } else {
      return undefined;
    }

    const abs = path.isAbsolute(file) ? file : path.join(root, file);
    const range = getSpanRange(abs, line, col, 1);
    const diagnostic = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Error);
    diagnostic.source = 'blood check';
    diagnostic.code = code;
    return { file: abs, diagnostic };
  }

  public dispose(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    if (this.activeAbort) {
      this.activeAbort.abort();
    }
    for (const mirror of this.tempMirrors.values()) {
      try { fs.rmSync(mirror, { recursive: true, force: true }); } catch { /* ignore */ }
    }
    this.tempMirrors.clear();
    this.collection.dispose();
    this.onDidUpdateEmitter.dispose();
  }
}
