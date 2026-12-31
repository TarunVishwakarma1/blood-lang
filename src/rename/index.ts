import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, pathsEqual } from '../bloodCli.js';
import { findScopedOccurrences, resolveScopeTarget } from '../index/tokenSearch.js';

function listBloodFiles(dir: string, out: string[] = []): string[] {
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
    if (entry.isDirectory()) listBloodFiles(full, out);
    else if (entry.isFile() && entry.name.endsWith('.blood') && entry.name !== 'package.blood' && entry.name !== 'workspace.blood') {
      out.push(full);
    }
  }
  return out;
}

export function registerBloodRename(): vscode.Disposable {
  return vscode.languages.registerRenameProvider(
    { scheme: 'file', language: 'blood' },
    {
      prepareRename(document, position) {
        const range = document.getWordRangeAtPosition(position, /[a-zA-Z_][a-zA-Z0-9_]*/);
        if (!range) {
          throw new Error('Place cursor on an identifier to rename.');
        }
        return range;
      },

      provideRenameEdits(document, position, newName) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(newName)) {
          throw new Error(`Invalid Blood identifier: "${newName}"`);
        }
        const range = document.getWordRangeAtPosition(position, /[a-zA-Z_][a-zA-Z0-9_]*/);
        if (!range) return new vscode.WorkspaceEdit();

        const target = resolveScopeTarget(
          document.getText(),
          position.line,
          range.start.character,
          range.end.character,
        );

        const root = findBloodRoot(document.uri.fsPath);
        const files = target.kind === 'local'
          ? [document.uri.fsPath]
          : root ? listBloodFiles(root) : [document.uri.fsPath];

        const edit = new vscode.WorkspaceEdit();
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

          const occurrences = findScopedOccurrences(source, target, pathsEqual(absFile, document.uri.fsPath));
          if (occurrences.length === 0) continue;
          const uri = vscode.Uri.file(absFile);
          for (const occ of occurrences) {
            edit.replace(
              uri,
              new vscode.Range(occ.line, occ.startCol, occ.line, occ.endCol),
              newName,
            );
          }
        }

        return edit;
      },
    },
  );
}
