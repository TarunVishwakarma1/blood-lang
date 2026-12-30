import * as vscode from 'vscode';
import { findEnclosingBlock } from '../index/tokenSearch.js';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

export interface EffectOrigin {
  line: number;
  callee: string;
  needs?: string;
  fails?: string;
}

/**
 * Traces which exact calls inside a function introduce `needs` services or `fails` errors.
 */
export function traceEffectsInBlock(
  document: vscode.TextDocument,
  startLine: number,
  endLine: number,
  index: BloodWorkspaceIndex,
): EffectOrigin[] {
  const origins: EffectOrigin[] = [];
  for (let i = startLine + 1; i <= endLine; i++) {
    const line = document.lineAt(i).text;
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) continue;

    const callRegex = /([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRegex.exec(line)) !== null) {
      const callee = m[1];
      if (['if', 'match', 'loop', 'for', 'while', 'return', 'catch', 'assert'].includes(callee)) continue;
      const sym = index.resolveSymbolBySuffix(callee);
      if (sym && (sym.needs || sym.fails)) {
        origins.push({
          line: i,
          callee,
          needs: sym.needs,
          fails: sym.fails,
        });
      }
    }

    if (/\bfail\b/.test(trimmed)) {
      origins.push({
        line: i,
        callee: 'fail',
        fails: trimmed.replace(/^.*?\bfail\s+/, '').split('{')[0]?.trim() || 'error',
      });
    }
  }
  return origins;
}

export function registerBloodEffectTrace(
  index: BloodWorkspaceIndex,
  outputChannel: vscode.OutputChannel,
): vscode.Disposable[] {
  const cmd = vscode.commands.registerCommand('blood.traceEffects', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'blood') {
      void vscode.window.showInformationMessage('Open a `.blood` file and place cursor inside a function.');
      return;
    }

    const block = findEnclosingBlock(editor.document.getText(), editor.selection.active.line);
    const header = editor.document.lineAt(block.startLine).text.trim();
    const origins = traceEffectsInBlock(editor.document, block.startLine, block.endLine, index);

    outputChannel.show(true);
    outputChannel.appendLine(`\n=== Effect & Failure Trace: ${header} ===`);
    if (origins.length === 0) {
      outputChannel.appendLine('  Pure — no `needs` services or `fails` calls found.');
      return;
    }

    for (const o of origins) {
      const tags: string[] = [];
      if (o.needs) tags.push(`needs { ${o.needs} }`);
      if (o.fails) tags.push(`fails { ${o.fails} }`);
      outputChannel.appendLine(`  line ${o.line + 1}: ${o.callee}  →  ${tags.join(' · ')}`);
    }
  });

  return [cmd];
}
