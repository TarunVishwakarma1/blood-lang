import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { resolveBloodBinary, runBlood } from '../bloodCli.js';

interface RawBbookCell {
  kind: 'code' | 'markdown';
  value: string;
}

interface RawBbookFile {
  cells?: RawBbookCell[];
}

function wrapCellAsBloodScript(code: string): string {
  const trimmed = code.trim();
  if (/\bfn\s+main\s*\(/.test(trimmed)) {
    return trimmed.includes('namespace ') ? trimmed : `namespace nb\n\n${trimmed}\n`;
  }
  const indented = trimmed
    .split(/\r?\n/)
    .map((l) => `    ${l}`)
    .join('\n');
  return [
    'namespace nb',
    '',
    'pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {',
    indented,
    '}',
    '',
  ].join('\n');
}

export function serializeBbook(cells: vscode.NotebookCellData[]): Uint8Array {
  const payload: RawBbookFile = {
    cells: cells.map((c) => ({
      kind: c.kind === vscode.NotebookCellKind.Markup ? 'markdown' : 'code',
      value: c.value,
    })),
  };
  return new TextEncoder().encode(`${JSON.stringify(payload, null, 2)}\n`);
}

export function deserializeBbook(content: Uint8Array): vscode.NotebookData {
  const text = new TextDecoder().decode(content).trim();
  if (!text) {
    return new vscode.NotebookData([]);
  }
  try {
    const parsed = JSON.parse(text) as RawBbookFile;
    const cells = (parsed.cells ?? []).map(
      (c) =>
        new vscode.NotebookCellData(
          c.kind === 'markdown' ? vscode.NotebookCellKind.Markup : vscode.NotebookCellKind.Code,
          c.value ?? '',
          c.kind === 'markdown' ? 'markdown' : 'blood',
        ),
    );
    return new vscode.NotebookData(cells);
  } catch {
    return new vscode.NotebookData([
      new vscode.NotebookCellData(vscode.NotebookCellKind.Code, text, 'blood'),
    ]);
  }
}

export function registerBloodNotebooks(): vscode.Disposable[] {
  const serializer = vscode.workspace.registerNotebookSerializer('blood-notebook', {
    deserializeNotebook: (content) => deserializeBbook(content),
    serializeNotebook: (data) => serializeBbook(data.cells),
  });

  const controller = vscode.notebooks.createNotebookController(
    'blood-notebook-kernel',
    'blood-notebook',
    'Blood CLI',
  );
  controller.supportedLanguages = ['blood'];
  controller.supportsExecutionOrder = true;
  let execOrder = 0;

  controller.executeHandler = async (cells) => {
    const binary = resolveBloodBinary();
    for (const cell of cells) {
      const execution = controller.createNotebookCellExecution(cell);
      execution.executionOrder = ++execOrder;
      execution.start(Date.now());

      if (!binary) {
        execution.replaceOutput([
          new vscode.NotebookCellOutput([
            vscode.NotebookCellOutputItem.text(
              'Could not find `blood` CLI. Set `blood.executablePath` in settings.',
              'text/plain',
            ),
          ]),
        ]);
        execution.end(false, Date.now());
        continue;
      }

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-nb-'));
      const scriptPath = path.join(tmpDir, 'cell.blood');
      try {
        fs.writeFileSync(scriptPath, wrapCellAsBloodScript(cell.document.getText()), 'utf8');
        const res = await runBlood(binary, ['run', scriptPath], tmpDir);
        const outputs: vscode.NotebookCellOutputItem[] = [];
        const stdout = res.stdout.trimEnd();
        const stderr = res.stderr.trimEnd();

        if (stdout) {
          if (stdout.trimStart().startsWith('<svg')) {
            outputs.push(vscode.NotebookCellOutputItem.text(stdout, 'image/svg+xml'));
          } else if (stdout.trimStart().startsWith('<!DOCTYPE html') || stdout.trimStart().startsWith('<html')) {
            outputs.push(vscode.NotebookCellOutputItem.text(stdout, 'text/html'));
          } else {
            outputs.push(vscode.NotebookCellOutputItem.stdout(stdout));
          }
        }
        if (stderr) {
          outputs.push(vscode.NotebookCellOutputItem.stderr(stderr));
        }

        execution.replaceOutput(
          outputs.length > 0 ? [new vscode.NotebookCellOutput(outputs)] : [],
        );
        execution.end(res.exitCode === 0, Date.now());
      } catch (err) {
        execution.replaceOutput([
          new vscode.NotebookCellOutput([
            vscode.NotebookCellOutputItem.error(err instanceof Error ? err : new Error(String(err))),
          ]),
        ]);
        execution.end(false, Date.now());
      } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  };

  const newNotebook = vscode.commands.registerCommand('blood.newNotebook', async () => {
    const data = new vscode.NotebookData([
      new vscode.NotebookCellData(
        vscode.NotebookCellKind.Markup,
        '# Blood Notebook\nRun any Blood cell below directly with `blood run`.',
        'markdown',
      ),
      new vscode.NotebookCellData(
        vscode.NotebookCellKind.Code,
        'std.sys.Stdio.write_out("Hello from Blood-Book!\\n")?',
        'blood',
      ),
    ]);
    const doc = await vscode.workspace.openNotebookDocument('blood-notebook', data);
    await vscode.window.showNotebookDocument(doc);
  });

  const exportBlood = vscode.commands.registerCommand('blood.exportNotebookBlood', async () => {
    const nb = vscode.window.activeNotebookEditor?.notebook;
    if (!nb || nb.notebookType !== 'blood-notebook') {
      void vscode.window.showInformationMessage('Open a `.bbook` Blood notebook first.');
      return;
    }
    const parts: string[] = [];
    for (const cell of nb.getCells()) {
      if (cell.kind === vscode.NotebookCellKind.Markup) {
        for (const l of cell.document.getText().split(/\r?\n/)) {
          parts.push(`// ${l}`);
        }
      } else {
        parts.push(cell.document.getText());
      }
      parts.push('');
    }
    const doc = await vscode.workspace.openTextDocument({
      language: 'blood',
      content: parts.join('\n'),
    });
    await vscode.window.showTextDocument(doc);
  });

  const exportMarkdown = vscode.commands.registerCommand('blood.exportNotebookMarkdown', async () => {
    const nb = vscode.window.activeNotebookEditor?.notebook;
    if (!nb || nb.notebookType !== 'blood-notebook') {
      void vscode.window.showInformationMessage('Open a `.bbook` Blood notebook first.');
      return;
    }
    const parts: string[] = [];
    for (const cell of nb.getCells()) {
      if (cell.kind === vscode.NotebookCellKind.Markup) {
        parts.push(cell.document.getText());
      } else {
        parts.push('```blood', cell.document.getText(), '```');
      }
      parts.push('');
    }
    const doc = await vscode.workspace.openTextDocument({
      language: 'markdown',
      content: parts.join('\n'),
    });
    await vscode.window.showTextDocument(doc);
  });

  return [serializer, controller, newNotebook, exportBlood, exportMarkdown];
}
