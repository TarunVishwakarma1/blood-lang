import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, isPathInside, pathsEqual } from '../bloodCli.js';
import { findAlwaysFailingFunctions, findUnreachableRanges } from './unreachable.js';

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
    if (entry.isDirectory()) collectBloodFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.blood') && entry.name !== 'package.blood' && entry.name !== 'workspace.blood') {
      out.push(full);
    }
  }
  return out;
}

/**
 * Provides instant, cached unreachable-code warnings & dimming across all open `.blood` editors.
 * - On edit (`updateDocument`): re-parses ONLY the edited buffer in memory (zero disk I/O).
 * - On open/save/create/delete (`refreshWorkspace`): refreshes disk cache for the package.
 */
export class BloodUnreachableDiagnostics implements vscode.Disposable {
  public readonly collection: vscode.DiagnosticCollection;
  private readonly alwaysFailingByFile = new Map<string, string[]>();
  private lastRoot: string | undefined;

  constructor() {
    this.collection = vscode.languages.createDiagnosticCollection('blood-unreachable');
  }

  public refreshDocument(document: vscode.TextDocument): void {
    if (document.languageId !== 'blood' || document.uri.scheme !== 'file') return;
    if (this.alwaysFailingByFile.size === 0) {
      this.refreshWorkspace(document.uri.fsPath);
      return;
    }
    this.updateDocument(document);
  }

  /**
   * Zero-disk-I/O update triggered on every keystroke.
   */
  public updateDocument(document: vscode.TextDocument): void {
    if (document.languageId !== 'blood' || document.uri.scheme !== 'file') return;
    const absFile = document.uri.fsPath;
    const prev = this.alwaysFailingByFile.get(absFile) ?? [];
    const next = findAlwaysFailingFunctions(document.getText());
    this.alwaysFailingByFile.set(absFile, next);

    const alwaysFailingChanged =
      prev.length !== next.length || prev.some((v, idx) => v !== next[idx]);

    const combined = this.getCombinedAlwaysFailing();
    if (alwaysFailingChanged) {
      this.applyToAllOpen(this.lastRoot ?? findBloodRoot(absFile), combined);
    } else {
      this.applyToDoc(document, combined);
    }
  }

  public refreshWorkspace(hintPath: string): void {
    const root = findBloodRoot(hintPath);
    this.lastRoot = root;
    const files = root ? collectBloodFiles(root) : [hintPath];

    this.alwaysFailingByFile.clear();
    for (const absFile of files) {
      const open = vscode.workspace.textDocuments.find((d) => pathsEqual(d.uri.fsPath, absFile));
      let source: string;
      if (open) {
        source = open.getText();
      } else {
        try {
          source = fs.readFileSync(absFile, 'utf8');
        } catch {
          continue;
        }
      }
      this.alwaysFailingByFile.set(absFile, findAlwaysFailingFunctions(source));
    }

    this.applyToAllOpen(root, this.getCombinedAlwaysFailing());
  }

  private getCombinedAlwaysFailing(): Set<string> {
    const set = new Set<string>();
    for (const list of this.alwaysFailingByFile.values()) {
      for (const fn of list) set.add(fn);
    }
    return set;
  }

  private applyToAllOpen(root: string | undefined, alwaysFailing: Set<string>): void {
    for (const doc of vscode.workspace.textDocuments) {
      if (doc.languageId !== 'blood' || doc.uri.scheme !== 'file') continue;
      if (root && !isPathInside(doc.uri.fsPath, root)) continue;
      this.applyToDoc(doc, alwaysFailing);
    }
  }

  private applyToDoc(doc: vscode.TextDocument, alwaysFailing: Set<string>): void {
    const findings = findUnreachableRanges(doc.getText(), alwaysFailing);
    const diags = findings.map((f) => {
      const d = new vscode.Diagnostic(
        new vscode.Range(f.startLine, f.startCol, f.endLine, f.endCol),
        f.message,
        vscode.DiagnosticSeverity.Warning,
      );
      d.source = 'blood-toolkit';
      d.code = 'unreachable_code';
      d.tags = [vscode.DiagnosticTag.Unnecessary];
      return d;
    });
    this.collection.set(doc.uri, diags);
  }

  public dispose(): void {
    this.collection.dispose();
  }
}
