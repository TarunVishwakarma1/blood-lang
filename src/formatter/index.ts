import * as vscode from 'vscode';
import { formatBlood } from './core.js';

export function registerBloodFormatter(): vscode.Disposable[] {
  const fullRange = (doc: vscode.TextDocument): vscode.Range => {
    const lastLine = Math.max(0, doc.lineCount - 1);
    const lastChar = doc.lineAt(lastLine).text.length;
    return new vscode.Range(0, 0, lastLine, lastChar);
  };

  const getOpts = (options: vscode.FormattingOptions) => {
    const config = vscode.workspace.getConfiguration('blood');
    return {
      enabled: config.get<boolean>('format.enabled', true),
      tabSize: config.get<number>('format.tabSize', options.tabSize || 4),
      printWidth: config.get<number>('format.printWidth', 100),
      insertSpaces: options.insertSpaces ?? true,
    };
  };

  const formatDocument = (document: vscode.TextDocument, options: vscode.FormattingOptions): vscode.TextEdit[] => {
    const opts = getOpts(options);
    if (!opts.enabled) return [];

    const original = document.getText();
    const formatted = formatBlood(original, opts);
    if (formatted === original) return [];

    return [vscode.TextEdit.replace(fullRange(document), formatted)];
  };

  const formatRange = (
    document: vscode.TextDocument,
    range: vscode.Range,
    options: vscode.FormattingOptions,
  ): vscode.TextEdit[] => {
    const opts = getOpts(options);
    if (!opts.enabled) return [];

    const lineRange = new vscode.Range(
      range.start.line,
      0,
      range.end.line,
      document.lineAt(range.end.line).text.length,
    );
    const original = document.getText(lineRange);
    const formatted = formatBlood(original, opts).replace(/\n$/, '');
    if (formatted === original) return [];

    return [vscode.TextEdit.replace(lineRange, formatted)];
  };

  return [
    vscode.languages.registerDocumentFormattingEditProvider(
      [{ scheme: 'file', language: 'blood' }, { scheme: 'file', language: 'blood-manifest' }],
      { provideDocumentFormattingEdits: formatDocument },
    ),
    vscode.languages.registerDocumentRangeFormattingEditProvider(
      [{ scheme: 'file', language: 'blood' }, { scheme: 'file', language: 'blood-manifest' }],
      { provideDocumentRangeFormattingEdits: formatRange },
    ),
  ];
}
