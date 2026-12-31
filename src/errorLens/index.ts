import * as vscode from 'vscode';

function shortFirstLine(msg: string, maxLen = 120): string {
  const first = msg.split(/\r?\n/)[0]?.trim() ?? '';
  return first.length > maxLen ? `${first.slice(0, maxLen - 1)}…` : first;
}

/**
 * Lightweight inline Error Lens: renders short error, warning, and unreachable-code
 * messages at the end of offending lines in `.blood` files.
 */
export function registerBloodErrorLens(): vscode.Disposable {
  const errorDec = vscode.window.createTextEditorDecorationType({
    after: {
      margin: '0 0 0 1.8em',
      color: '#ff6b7a',
      fontStyle: 'italic',
    },
    backgroundColor: 'rgba(225, 29, 56, 0.08)',
    isWholeLine: true,
  });

  const warnDec = vscode.window.createTextEditorDecorationType({
    after: {
      margin: '0 0 0 1.8em',
      color: '#fbbf24',
      fontStyle: 'italic',
    },
    backgroundColor: 'rgba(251, 191, 36, 0.06)',
    isWholeLine: true,
  });

  const hintDec = vscode.window.createTextEditorDecorationType({
    after: {
      margin: '0 0 0 1.8em',
      color: new vscode.ThemeColor('editorCodeLens.foreground'),
      fontStyle: 'italic',
    },
  });

  const refreshEditor = (editor: vscode.TextEditor | undefined) => {
    if (!editor) return;
    if (
      editor.document.languageId !== 'blood' ||
      !vscode.workspace.getConfiguration('blood').get<boolean>('errorLens.enabled', true)
    ) {
      editor.setDecorations(errorDec, []);
      editor.setDecorations(warnDec, []);
      editor.setDecorations(hintDec, []);
      return;
    }

    const errors: vscode.DecorationOptions[] = [];
    const warns: vscode.DecorationOptions[] = [];
    const hints: vscode.DecorationOptions[] = [];
    const seenLine = new Map<number, vscode.Diagnostic>();

    for (const d of vscode.languages.getDiagnostics(editor.document.uri)) {
      const line = d.range.start.line;
      const existing = seenLine.get(line);
      // Keep highest severity diagnostic per line (Error=0 < Warning=1 < Info=2 < Hint=3)
      if (!existing || d.severity < existing.severity) {
        seenLine.set(line, d);
      }
    }

    for (const [line, d] of seenLine) {
      if (line >= editor.document.lineCount) continue;
      const endCol = editor.document.lineAt(line).text.length;
      const text = shortFirstLine(d.message);
      if (!text) continue;

      const opt: vscode.DecorationOptions = {
        range: new vscode.Range(line, endCol, line, endCol),
        renderOptions: {
          after: {
            contentText: d.severity === vscode.DiagnosticSeverity.Error
              ? `✖ ${text}`
              : d.severity === vscode.DiagnosticSeverity.Warning
                ? `⚠ ${text}`
                : `ℹ ${text}`,
          },
        },
      };

      if (d.severity === vscode.DiagnosticSeverity.Error) errors.push(opt);
      else if (d.severity === vscode.DiagnosticSeverity.Warning) warns.push(opt);
      else hints.push(opt);
    }

    editor.setDecorations(errorDec, errors);
    editor.setDecorations(warnDec, warns);
    editor.setDecorations(hintDec, hints);
  };

  const refreshAll = () => {
    for (const ed of vscode.window.visibleTextEditors) {
      refreshEditor(ed);
    }
  };

  refreshAll();

  return vscode.Disposable.from(
    errorDec,
    warnDec,
    hintDec,
    vscode.languages.onDidChangeDiagnostics(refreshAll),
    vscode.window.onDidChangeActiveTextEditor(refreshEditor),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('blood.errorLens.enabled')) refreshAll();
    }),
  );
}
