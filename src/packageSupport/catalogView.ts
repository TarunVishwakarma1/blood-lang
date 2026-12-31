import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

interface CatalogPackage {
  name: string;
  category?: string;
  summary?: string;
  early?: boolean;
  caps?: string[];
  ffi?: string;
}

interface CatalogJson {
  packages?: CatalogPackage[];
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function registerBloodPackageCatalog(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  let panel: vscode.WebviewPanel | undefined;

  const openCatalog = async () => {
    const binary = resolveBloodBinary();
    if (!binary) {
      void vscode.window.showErrorMessage('Could not find `blood` CLI. Set `blood.executablePath`.');
      return;
    }

    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const root =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      process.cwd();

    const res = await runBlood(binary, ['pkg', 'search', '--json'], root);
    let packages: CatalogPackage[] = [];
    try {
      const parsed = JSON.parse(res.stdout) as CatalogJson;
      packages = parsed.packages ?? [];
    } catch {
      void vscode.window.showErrorMessage('Failed to load Blood package catalog.');
      return;
    }

    if (!panel) {
      panel = vscode.window.createWebviewPanel(
        'bloodPkgCatalog',
        `Blood Packages (${packages.length})`,
        vscode.ViewColumn.One,
        { enableScripts: true },
      );
      panel.webview.onDidReceiveMessage(async (msg: { type?: string; name?: string }) => {
        if (!msg.name) return;
        const bin = resolveBloodBinary();
        const act = vscode.window.activeTextEditor?.document.uri.fsPath;
        const cwd =
          (act ? findBloodRoot(act) : undefined) ??
          vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!bin || !cwd) {
          void vscode.window.showErrorMessage('Open a Blood package (containing `package.blood`) first.');
          return;
        }
        const args = msg.type === 'preview' ? ['pkg', 'add', msg.name, '--dry-run'] : ['pkg', 'add', msg.name];
        outputChannel.show(true);
        outputChannel.appendLine(`\n$ blood ${args.join(' ')}`);
        const out = await runBlood(bin, args, cwd);
        if (out.stdout.trim()) outputChannel.appendLine(out.stdout.trimEnd());
        if (out.stderr.trim()) outputChannel.appendLine(out.stderr.trimEnd());
      });
      panel.onDidDispose(() => {
        panel = undefined;
      });
    } else {
      panel.reveal(vscode.ViewColumn.One);
    }

    const cards = packages
      .map((p) => {
        const caps = (p.caps ?? []).map((c) => `<span class="badge cap">.${escapeHtml(c)}</span>`).join('');
        const early = p.early ? '<span class="badge early">early</span>' : '';
        const ffi = p.ffi && p.ffi !== 'none' ? `<span class="badge ffi">ffi: ${escapeHtml(p.ffi)}</span>` : '';
        const searchKey = escapeHtml(`${p.name} ${p.category ?? ''} ${p.summary ?? ''}`.toLowerCase());
        return `<div class="card" data-q="${searchKey}">
          <div class="top">
            <div>
              <span class="name">${escapeHtml(p.name)}</span>
              <span class="cat">${escapeHtml(p.category ?? '')}</span>
            </div>
            <div class="actions">
              <button class="btn secondary" data-act="preview" data-name="${escapeHtml(p.name)}">Preview</button>
              <button class="btn primary" data-act="add" data-name="${escapeHtml(p.name)}">Add</button>
            </div>
          </div>
          <p>${escapeHtml(p.summary ?? '')}</p>
          <div class="badges">${early}${ffi}${caps || '<span class="badge pure">pure</span>'}</div>
        </div>`;
      })
      .join('\n');

    panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-editor-foreground); padding: 18px 24px; }
  h1 { margin: 0 0 4px; color: #ff5c6c; font-size: 20px; }
  p.sub { opacity: 0.75; margin: 0 0 14px; font-size: 12px; }
  input { width: 100%; box-sizing: border-box; padding: 8px 12px; margin-bottom: 16px; border-radius: 6px; border: 1px solid var(--vscode-input-border); background: var(--vscode-input-background); color: var(--vscode-input-foreground); font-size: 13px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
  .card { border: 1px solid var(--vscode-panel-border); border-radius: 8px; padding: 12px 14px; background: var(--vscode-editorWidget-background); }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .name { font-family: var(--vscode-editor-font-family); font-weight: 700; font-size: 14px; }
  .cat { display: block; font-size: 11px; opacity: 0.65; }
  p { font-size: 12px; margin: 8px 0 10px; line-height: 1.45; }
  .badges { display: flex; flex-wrap: wrap; gap: 6px; }
  .badge { font-size: 10px; padding: 2px 6px; border-radius: 999px; }
  .badge.cap { background: rgba(56, 189, 248, 0.18); color: #38bdf8; }
  .badge.early { background: rgba(251, 191, 36, 0.18); color: #fbbf24; }
  .badge.ffi { background: rgba(248, 113, 113, 0.2); color: #f87171; }
  .badge.pure { background: rgba(74, 222, 128, 0.18); color: #4ade80; }
  .actions { display: flex; gap: 6px; }
  .btn { cursor: pointer; border: none; border-radius: 4px; padding: 4px 8px; font-size: 11px; font-weight: 600; }
  .btn.primary { background: #e11d38; color: #fff; }
  .btn.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
</style>
</head>
<body>
  <h1>Blood First-Party Package Catalog</h1>
  <p class="sub">${packages.length} offline packages — click <strong>Preview</strong> to inspect required <code>Grant</code>s &amp; capabilities (<code>--dry-run</code>), or <strong>Add</strong> to install.</p>
  <input id="q" placeholder="Filter packages by name, category, or description..." autofocus />
  <div class="grid" id="grid">${cards}</div>
  <script>
    const vscode = acquireVsCodeApi();
    const input = document.getElementById('q');
    const cards = Array.from(document.querySelectorAll('.card'));
    input.addEventListener('input', () => {
      const term = input.value.trim().toLowerCase();
      for (const c of cards) {
        c.style.display = !term || c.dataset.q.includes(term) ? '' : 'none';
      }
    });
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      vscode.postMessage({ type: btn.dataset.act, name: btn.dataset.name });
    });
  </script>
</body>
</html>`;
  };

  return [
    vscode.commands.registerCommand('blood.pkgCatalog', openCatalog),
  ];
}
