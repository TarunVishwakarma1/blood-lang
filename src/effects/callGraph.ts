import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot } from '../bloodCli.js';
import { findEnclosingBlock } from '../index/tokenSearch.js';
import type { BloodSymbol, BloodWorkspaceIndex } from '../index/workspaceIndex.js';

export interface EffectNode {
  name: string;
  needs: string[];
  fails: string[];
  file?: string;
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
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function findFnStartLine(source: string, sym: BloodSymbol): number {
  const short = sym.name.split('.').pop() ?? sym.name;
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (new RegExp(`^\\s*(?:pub\\s+|priv\\s+)?fn\\s+(?:[A-Z][a-zA-Z0-9_]*\\.)?${short}\\b`).test(lines[i])) {
      return i;
    }
  }
  return 0;
}

function collectCallsInBlock(
  source: string,
  startLine: number,
  endLine: number,
  absFile: string,
  index: BloodWorkspaceIndex,
  visited: Set<string>,
  depth: number,
  root: string | undefined,
): EffectNode[] {
  if (depth <= 0) return [];
  const lines = source.split(/\r?\n/);
  const children: EffectNode[] = [];
  const seen = new Set<string>();

  for (let i = startLine + 1; i <= Math.min(endLine, lines.length - 1); i++) {
    const line = lines[i];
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
      if (!sym || (!sym.needs && !sym.fails)) continue;

      let childFile: string | undefined = sym.file && root ? path.join(root, sym.file) : undefined;
      let childLine = i + 1;
      let subChildren: EffectNode[] = [];

      if (!sym.isStd && sym.file && root && !visited.has(sym.name)) {
        const targetAbs = path.isAbsolute(sym.file) ? sym.file : path.join(root, sym.file);
        if (fs.existsSync(targetAbs)) {
          try {
            const targetSrc = fs.readFileSync(targetAbs, 'utf8');
            const fnLine = findFnStartLine(targetSrc, sym);
            const fnBlock = findEnclosingBlock(targetSrc, fnLine);
            visited.add(sym.name);
            subChildren = collectCallsInBlock(
              targetSrc,
              fnBlock.startLine,
              fnBlock.endLine,
              targetAbs,
              index,
              visited,
              depth - 1,
              root,
            );
            childFile = targetAbs;
            childLine = fnLine + 1;
          } catch {
            // ignore read error
          }
        }
      }

      children.push({
        name: sym.name,
        needs: splitList(sym.needs),
        fails: splitList(sym.fails),
        file: childFile ?? absFile,
        line: childLine,
        children: subChildren,
      });
    }

    if (/\bfail\b/.test(line)) {
      const errName = line.replace(/^.*?\bfail\s+/, '').split('{')[0]?.trim() || 'Error';
      children.push({
        name: `fail ${shortLabel(errName)}`,
        needs: [],
        fails: [errName],
        file: absFile,
        line: i + 1,
        children: [],
      });
    }
  }

  return children;
}

/**
 * Builds a recursive multi-hop Effect & Failure propagation tree starting from
 * the function around `cursorLine` in `document`.
 */
export function buildEffectGraph(
  document: vscode.TextDocument,
  cursorLine: number,
  index: BloodWorkspaceIndex,
  maxDepth = 5,
): EffectNode {
  const text = document.getText();
  const block = findEnclosingBlock(text, cursorLine);
  const header = document.lineAt(block.startLine).text.trim();
  const fnMatch = header.match(/fn\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
  const rootName = fnMatch ? fnMatch[1] : 'block';
  const rootSym = index.resolveSymbolBySuffix(rootName);
  const root = findBloodRoot(document.uri.fsPath);
  const visited = new Set<string>([rootSym?.name ?? rootName]);

  return {
    name: rootSym?.name ?? rootName,
    needs: splitList(rootSym?.needs),
    fails: splitList(rootSym?.fails),
    file: document.uri.fsPath,
    line: block.startLine + 1,
    children: collectCallsInBlock(
      text,
      block.startLine,
      block.endLine,
      document.uri.fsPath,
      index,
      visited,
      maxDepth,
      root,
    ),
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
  const dataAttrs = node.file
    ? `data-file="${escapeHtml(node.file)}" data-line="${node.line ?? 1}"`
    : '';
  const kids = node.children.length
    ? `<div class="children">${node.children.map((c) => renderNode(c)).join('')}</div>`
    : '';

  return `<div class="node ${isRoot ? 'root' : ''}">
    <div class="node-head ${node.file ? 'clickable' : ''}" ${dataAttrs}>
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
        { enableScripts: true },
      );
      panel.webview.onDidReceiveMessage(async (msg: { type?: string; file?: string; line?: number }) => {
        if (msg.type === 'jump' && msg.file) {
          const uri = vscode.Uri.file(msg.file);
          const line = Math.max(0, (msg.line ?? 1) - 1);
          const doc = await vscode.workspace.openTextDocument(uri);
          const ed = await vscode.window.showTextDocument(doc, vscode.ViewColumn.One);
          const pos = new vscode.Position(line, 0);
          ed.selection = new vscode.Selection(pos, pos);
          ed.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
        }
      });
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
  .node-head.clickable { cursor: pointer; }
  .node-head.clickable:hover .name { text-decoration: underline; }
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
  <p class="sub">Recursive call graph for <code>${escapeHtml(root.name)}</code> — click any node to jump to its source.</p>
  ${renderNode(root, true)}
  <script>
    const vscode = acquireVsCodeApi();
    document.querySelectorAll('.clickable[data-file]').forEach(el => {
      el.addEventListener('click', () => {
        vscode.postMessage({ type: 'jump', file: el.dataset.file, line: Number(el.dataset.line || 1) });
      });
    });
  </script>
</body>
</html>`;
  });

  return [cmd];
}
