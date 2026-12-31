import * as vscode from 'vscode';
import { findEnclosingBlock } from '../index/tokenSearch.js';
import type { BloodSymbol, BloodWorkspaceIndex } from '../index/workspaceIndex.js';

export interface EffectNode {
  name: string;
  needs: string[];
  fails: string[];
  line?: number;
  children: EffectNode[];
}

function splitList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function shortLabel(s: string): string {
  const parts = s.split('.');
  return parts[parts.length - 1] || s;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Builds an interactive Effect & Failure propagation tree starting from the function
 * around `cursorLine` in `document`.
 */
export function buildEffectGraph(
  document: vscode.TextDocument,
  cursorLine: number,
  index: BloodWorkspaceIndex,
): EffectNode {
  const text = document.getText();
  const block = findEnclosingBlock(text, cursorLine);
  const header = document.lineAt(block.startLine).text.trim();
  const fnMatch = header.match(/fn\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
  const rootName = fnMatch ? fnMatch[1] : 'block';

  const rootSym = index.resolveSymbolBySuffix(rootName);
  const children: EffectNode[] = [];
  const seen = new Set<string>();

  for (let i = block.startLine + 1; i <= block.endLine; i++) {
    const line = document.lineAt(i).text;
    if (line.trim().startsWith('//')) continue;

    const callRegex = /([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRegex.exec(line)) !== null) {
      const callee = m[1];
      if (['if', 'match', 'loop', 'for', 'while', 'return', 'catch', 'assert'].includes(callee)) continue;
      const key = `${i}:${callee}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const sym = index.resolveSymbolBySuffix(callee);
      if (sym && (sym.needs || sym.fails)) {
        children.push(nodeFromSymbol(sym, i + 1));
      }
    }

    if (/\bfail\b/.test(line)) {
      const errName = line.replace(/^.*?\bfail\s+/, '').split('{')[0]?.trim() || 'Error';
      children.push({
        name: `fail ${shortLabel(errName)}`,
        needs: [],
        fails: [errName],
        line: i + 1,
        children: [],
      });
    }
  }

  return {
    name: rootSym?.name ?? rootName,
    needs: splitList(rootSym?.needs),
    fails: splitList(rootSym?.fails),
    line: block.startLine + 1,
    children,
  };
}

function nodeFromSymbol(sym: BloodSymbol, line?: number): EffectNode {
  return {
    name: sym.name,
    needs: splitList(sym.needs),
    fails: splitList(sym.fails),
    line,
    children: [],
  };
}

function renderNode(node: EffectNode, isRoot = false): string {
  const needsBadges = node.needs
    .map((n) => `<span class="badge needs">needs ${escapeHtml(shortLabel(n))}</span>`)
    .join('');
  const failsBadges = node.fails
    .map((f) => `<span class="badge fails">fails ${escapeHtml(shortLabel(f))}</span>`)
    .join('');
  const pureBadge = !needsBadges && !failsBadges ? '<span class="badge pure">pure</span>' : '';
  const lineTag = node.line ? `<span class="line">line ${node.line}</span>` : '';
  const kids = node.children.length
    ? `<div class="children">${node.children.map((c) => renderNode(c)).join('')}</div>`
    : '';

  return `<div class="node ${isRoot ? 'root' : ''}">
    <div class="node-head">
      <span class="name">${escapeHtml(node.name)}</span>
      ${lineTag}
      ${needsBadges}${failsBadges}${pureBadge}
    </div>
    ${kids}
  </div>`;
}

export function registerBloodEffectGraph(index: BloodWorkspaceIndex): vscode.Disposable[] {
  let panel: vscode.WebviewPanel | undefined;

  const cmd = vscode.commands.registerCommand('blood.effectGraph', () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'blood') {
      void vscode.window.showInformationMessage('Open a `.blood` file and place cursor inside a function.');
      return;
    }

    const root = buildEffectGraph(editor.document, editor.selection.active.line, index);

    if (!panel) {
      panel = vscode.window.createWebviewPanel(
        'bloodEffectGraph',
        `Effect Graph: ${root.name}`,
        vscode.ViewColumn.Beside,
        { enableScripts: false },
      );
      panel.onDidDispose(() => {
        panel = undefined;
      });
    } else {
      panel.title = `Effect Graph: ${root.name}`;
      panel.reveal(vscode.ViewColumn.Beside);
    }

    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-editor-foreground); padding: 20px; }
  h1 { font-size: 18px; margin: 0 0 6px; color: #ff5c6c; }
  p.sub { opacity: 0.75; margin: 0 0 18px; font-size: 12px; }
  .node { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 10px 14px; margin: 8px 0; background: var(--vscode-editorWidget-background); }
  .node.root { border-color: #ff4d5a; }
  .node-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .name { font-family: var(--vscode-editor-font-family); font-weight: 600; }
  .line { font-size: 11px; opacity: 0.65; }
  .children { margin-top: 10px; margin-left: 16px; border-left: 2px solid var(--vscode-panel-border); padding-left: 14px; }
  .badge { font-size: 11px; padding: 2px 7px; border-radius: 999px; font-weight: 500; }
  .badge.needs { background: rgba(56, 189, 248, 0.18); color: #38bdf8; }
  .badge.fails { background: rgba(248, 113, 113, 0.2); color: #f87171; }
  .badge.pure { background: rgba(74, 222, 128, 0.18); color: #4ade80; }
</style>
</head>
<body>
  <h1>Effect &amp; Failure Flow</h1>
  <p class="sub">Services (<code>needs</code>) and errors (<code>fails</code>) flowing into <code>${escapeHtml(root.name)}</code></p>
  ${renderNode(root, true)}
</body>
</html>`;
  });

  return [cmd];
}
