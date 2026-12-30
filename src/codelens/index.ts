import * as vscode from 'vscode';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

export function registerBloodCodeLens(index: BloodWorkspaceIndex): vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const sub = index.onDidUpdate(() => emitter.fire());

  const provider = vscode.languages.registerCodeLensProvider(
    { scheme: 'file', language: 'blood' },
    {
      onDidChangeCodeLenses: emitter.event,
      provideCodeLenses(document) {
        const enabled = vscode.workspace
          .getConfiguration('blood')
          .get<boolean>('codelens.enabled', true);
        if (!enabled) {
          return [];
        }

        const lenses: vscode.CodeLens[] = [];
        const fileSymbols = index.getWorkspaceSymbolsForFile(document.uri.fsPath);
        const byShortName = new Map<string, number>();
        for (const sym of fileSymbols) {
          if (typeof sym.callers === 'number') {
            const short = sym.name.split('.').pop() ?? sym.name;
            byShortName.set(short, sym.callers);
          }
        }

        for (let i = 0; i < document.lineCount; i++) {
          const text = document.lineAt(i).text;
          const range = new vscode.Range(i, 0, i, text.length);

          // `test "name" {`
          const testMatch = text.match(/^\s*test\s+"([^"]+)"/);
          if (testMatch) {
            lenses.push(
              new vscode.CodeLens(range, {
                title: '▶ Run Test',
                command: 'blood.testOne',
                arguments: [testMatch[1]],
                tooltip: `Run \`blood test --exact -k "${testMatch[1]}"\``,
              }),
            );
            continue;
          }

          // `pub fn main(` or `fn name(`
          const fnMatch = text.match(/^\s*(?:pub\s+|priv\s+)?fn\s+(?:[A-Z][a-zA-Z0-9_]*\.)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:<[^>]*>)?\s*\(/);
          if (fnMatch) {
            const name = fnMatch[1];
            if (name === 'main') {
              lenses.push(
                new vscode.CodeLens(range, {
                  title: '▶ Run',
                  command: 'blood.run',
                  tooltip: 'Run `blood run`',
                }),
              );
            }
            const callers = byShortName.get(name);
            if (typeof callers === 'number' && name !== 'main') {
              lenses.push(
                new vscode.CodeLens(range, {
                  title: callers === 1 ? '1 caller' : `${callers} callers`,
                  command: '',
                }),
              );
            }
          }
        }

        return lenses;
      },
    },
  );

  return vscode.Disposable.from(emitter, sub, provider);
}
