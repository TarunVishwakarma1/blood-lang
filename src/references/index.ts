import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, pathsEqual, resolveBloodBinary, runBlood } from '../bloodCli.js';
import { findScopedOccurrences, resolveScopeTarget } from '../index/tokenSearch.js';

interface ShowCallersJson {
  callers?: Array<{
    file?: string;
    line?: number;
  }>;
}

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

export function registerBloodReferences(): vscode.Disposable {
  return vscode.languages.registerReferenceProvider(
    { scheme: 'file', language: 'blood' },
    {
      async provideReferences(document, position) {
        const wordRange = document.getWordRangeAtPosition(position, /[a-zA-Z_][a-zA-Z0-9_]*/);
        if (!wordRange) return [];

        const target = resolveScopeTarget(
          document.getText(),
          position.line,
          wordRange.start.character,
          wordRange.end.character,
        );

        const root = findBloodRoot(document.uri.fsPath);
        const files = target.kind === 'local'
          ? [document.uri.fsPath]
          : root ? listBloodFiles(root) : [document.uri.fsPath];

        const locations: vscode.Location[] = [];
        const seenKeys = new Set<string>();
        const pushLoc = (absFile: string, line: number, startCol: number, endCol: number) => {
          const key = `${absFile}:${line}:${startCol}`;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          locations.push(
            new vscode.Location(
              vscode.Uri.file(absFile),
              new vscode.Range(line, startCol, line, endCol),
            ),
          );
        };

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
          const isSame = pathsEqual(absFile, document.uri.fsPath);
          for (const occ of findScopedOccurrences(source, target, isSame)) {
            pushLoc(absFile, occ.line, occ.startCol, occ.endCol);
          }
        }

        // Enrich with `blood show --callers --json` for qualified symbols
        const binary = resolveBloodBinary();
        if (binary && root && target.kind === 'symbol' && target.qualifiedName) {
          const res = await runBlood(binary, ['show', '--callers', '--json', target.qualifiedName], root);
          if (res.exitCode === 0 && res.stdout.trim()) {
            try {
              const parsed = JSON.parse(res.stdout) as ShowCallersJson;
              for (const c of parsed.callers ?? []) {
                if (!c.file || !c.line) continue;
                const abs = path.isAbsolute(c.file) ? c.file : path.join(root, c.file);
                pushLoc(abs, Math.max(0, c.line - 1), 0, 1);
              }
            } catch {
              // ignore
            }
          }
        }

        return locations;
      },
    },
  );
}
