import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

const GUIDE_TOPICS = [
  'overview',
  'std',
  'language',
  'ownership',
  'effects',
  'bytes',
  'packages',
  'concurrency',
  'testing',
  'ui',
  'perf',
  'ffi',
  'style',
  'naming',
  'traps',
  'upgrading',
];

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function renderMarkdownLite(md: string): string {
  const lines = md.split(/\r?\n/);
  const html: string[] = [];
  let inCode = false;
  let codeLang = '';
  let codeBuf: string[] = [];

  for (const raw of lines) {
    if (raw.startsWith('```')) {
      if (!inCode) {
        inCode = true;
        codeLang = raw.slice(3).trim();
        codeBuf = [];
      } else {
        html.push(
          `<pre data-lang="${escapeHtml(codeLang)}"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`,
        );
        inCode = false;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }

    const fmt = (s: string) =>
      escapeHtml(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    if (raw.startsWith('### ')) html.push(`<h3>${fmt(raw.slice(4))}</h3>`);
    else if (raw.startsWith('## ')) html.push(`<h2>${fmt(raw.slice(3))}</h2>`);
    else if (raw.startsWith('# ')) html.push(`<h1>${fmt(raw.slice(2))}</h1>`);
    else if (raw.startsWith('- ')) html.push(`<li>${fmt(raw.slice(2))}</li>`);
    else if (!raw.trim()) html.push('<div class="spacer"></div>');
    else html.push(`<p>${fmt(raw)}</p>`);
  }

  return html.join('\n');
}

export function registerBloodGuide(): vscode.Disposable[] {
  let panel: vscode.WebviewPanel | undefined;

  const openGuide = async (topicArg?: string) => {
    const binary = resolveBloodBinary();
    if (!binary) {
      void vscode.window.showErrorMessage('Could not find `blood` CLI.');
      return;
    }

    let topic = topicArg?.trim();
    if (!topic) {
      topic = await vscode.window.showQuickPick(GUIDE_TOPICS, {
        placeHolder: 'Choose a Blood guide topic',
      });
    }
    if (!topic) return;

    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const cwd =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      process.cwd();

    const res = await runBlood(binary, ['guide', topic, '--json'], cwd);
    let body = res.stdout;
    try {
      const parsed = JSON.parse(res.stdout) as { text?: string };
      if (parsed.text) body = parsed.text;
    } catch {
      // plain text fallback
    }

    if (!panel) {
      panel = vscode.window.createWebviewPanel(
        'bloodGuide',
        `Blood Guide: ${topic}`,
        vscode.ViewColumn.Beside,
        { enableScripts: false },
      );
      panel.onDidDispose(() => {
        panel = undefined;
      });
    } else {
      panel.title = `Blood Guide: ${topic}`;
      panel.reveal(vscode.ViewColumn.Beside);
    }

    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-editor-foreground); padding: 16px 24px; line-height: 1.55; max-width: 820px; }
  h1 { border-bottom: 1px solid var(--vscode-panel-border); padding-bottom: 6px; color: #ff5c6c; }
  h2 { margin-top: 22px; color: var(--vscode-symbolIcon-functionForeground); }
  code { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); padding: 1px 5px; border-radius: 3px; }
  pre { background: var(--vscode-textCodeBlock-background); padding: 12px 14px; border-radius: 6px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  li { margin: 4px 0; }
  .spacer { height: 8px; }
</style>
</head>
<body>
${renderMarkdownLite(body)}
</body>
</html>`;
  };

  return [
    vscode.commands.registerCommand('blood.openGuide', openGuide),
  ];
}
