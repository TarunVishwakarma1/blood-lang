import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

export function registerBloodProfiling(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const decoration = vscode.window.createTextEditorDecorationType({
    after: {
      margin: '0 0 0 1.2em',
      color: new vscode.ThemeColor('editorCodeLens.foreground'),
      fontStyle: 'italic',
    },
  });

  const applyBenchDecorations = (editor: vscode.TextEditor, rawJson: string) => {
    const ranges: vscode.DecorationOptions[] = [];
    try {
      const parsed = JSON.parse(rawJson) as {
        benchmarks?: Array<{ name?: string; median_ns?: number; mean_ns?: number }>;
        results?: Array<{ name?: string; median_ns?: number; mean_ns?: number }>;
      };
      const items = parsed.benchmarks ?? parsed.results ?? [];
      for (const item of items) {
        const short = item.name?.split('.').pop();
        if (!short) continue;
        const ns = item.median_ns ?? item.mean_ns;
        if (typeof ns !== 'number') continue;
        const label = ns >= 1e6 ? `${(ns / 1e6).toFixed(2)} ms` : ns >= 1e3 ? `${(ns / 1e3).toFixed(1)} µs` : `${ns.toFixed(0)} ns`;

        for (let i = 0; i < editor.document.lineCount; i++) {
          const text = editor.document.lineAt(i).text;
          if (new RegExp(`\\bfn\\s+(?:[A-Z][a-zA-Z0-9_]*\\.)?${short}\\b`).test(text)) {
            ranges.push({
              range: new vscode.Range(i, text.length, i, text.length),
              renderOptions: { after: { contentText: `⏱ ${label}` } },
            });
            break;
          }
        }
      }
    } catch {
      // ignore non-JSON output
    }
    editor.setDecorations(decoration, ranges);
  };

  const runTool = async (verb: 'profile' | 'bench') => {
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
    outputChannel.appendLine(`\n$ blood ${verb}`);
    const res = await runBlood(binary, [verb, '--json'], root);
    if (res.stdout.trim()) outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) outputChannel.appendLine(res.stderr.trimEnd());

    if (verb === 'bench' && vscode.window.activeTextEditor) {
      applyBenchDecorations(vscode.window.activeTextEditor, res.stdout);
    }
  };

  return [
    decoration,
    vscode.commands.registerCommand('blood.profile', () => runTool('profile')),
    vscode.commands.registerCommand('blood.bench', () => runTool('bench')),
    vscode.commands.registerCommand('blood.clearPerfDecorations', () => {
      vscode.window.activeTextEditor?.setDecorations(decoration, []);
    }),
  ];
}
