import * as vscode from 'vscode';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

function findActiveCall(linePrefix: string): { callee: string; activeParam: number } | undefined {
  let depth = 0;
  let commas = 0;
  for (let i = linePrefix.length - 1; i >= 0; i--) {
    const ch = linePrefix[i];
    if (ch === ')') {
      depth++;
    } else if (ch === '(') {
      if (depth === 0) {
        const before = linePrefix.slice(0, i).trimEnd();
        const match = before.match(/([a-zA-Z_][a-zA-Z0-9_.]*)$/);
        if (!match) return undefined;
        return { callee: match[1], activeParam: commas };
      }
      depth--;
    } else if (ch === ',' && depth === 0) {
      commas++;
    }
  }
  return undefined;
}

export function registerBloodSignatureHelp(index: BloodWorkspaceIndex): vscode.Disposable {
  return vscode.languages.registerSignatureHelpProvider(
    { scheme: 'file', language: 'blood' },
    {
      provideSignatureHelp(document, position) {
        const linePrefix = document.lineAt(position).text.slice(0, position.character);
        const call = findActiveCall(linePrefix);
        if (!call) return undefined;

        const sym = index.resolveSymbolBySuffix(call.callee);
        if (!sym) return undefined;

        const info = new vscode.SignatureInformation(sym.sig);
        const md = new vscode.MarkdownString();
        if (sym.needs) md.appendMarkdown(`**needs:** \`{ ${sym.needs} }\`\n\n`);
        if (sym.fails) md.appendMarkdown(`**fails:** \`{ ${sym.fails} }\`\n\n`);
        if (sym.doc) md.appendMarkdown(sym.doc);
        info.documentation = md;

        info.parameters = sym.params.map((p) => new vscode.ParameterInformation(p));

        const help = new vscode.SignatureHelp();
        help.signatures = [info];
        help.activeSignature = 0;
        help.activeParameter = Math.min(call.activeParam, Math.max(0, sym.params.length - 1));
        return help;
      },
    },
    '(',
    ',',
  );
}
