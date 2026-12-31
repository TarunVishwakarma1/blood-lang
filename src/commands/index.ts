import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';
import type { BloodDiagnosticsManager } from '../diagnostics/index.js';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';
import type { BloodLspManager } from '../lsp/client.js';

function getActiveBloodRoot(): string | undefined {
  const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
  if (activeFile) {
    const root = findBloodRoot(activeFile);
    if (root) {
      return root;
    }
  }

  const folders = vscode.workspace.workspaceFolders;
  if (folders) {
    for (const folder of folders) {
      const root = findBloodRoot(folder.uri.fsPath);
      if (root) {
        return root;
      }
    }
    if (folders.length > 0) {
      return folders[0].uri.fsPath;
    }
  }

  return undefined;
}

async function runBloodCommand(
  args: string[],
  outputChannel: vscode.OutputChannel,
): Promise<void> {
  const binary = resolveBloodBinary();
  if (!binary) {
    void vscode.window.showErrorMessage(
      'Could not find `blood` CLI. Set `blood.executablePath` in settings.',
    );
    return;
  }

  const cwd = getActiveBloodRoot();
  if (!cwd) {
    void vscode.window.showErrorMessage(
      'Open a Blood package (containing `package.blood` or `workspace.blood`) first.',
    );
    return;
  }

  outputChannel.show(true);
  outputChannel.appendLine(`\n$ blood ${args.join(' ')}  (in ${cwd})`);

  const result = await runBlood(binary, args, cwd);
  if (result.stdout.trim().length > 0) {
    outputChannel.appendLine(result.stdout.trimEnd());
  }
  if (result.stderr.trim().length > 0) {
    outputChannel.appendLine(result.stderr.trimEnd());
  }
  if (result.exitCode !== 0) {
    outputChannel.appendLine(`[exited with code ${result.exitCode}]`);
  }
}

export function registerBloodCommands(
  lsp: BloodLspManager,
  index: BloodWorkspaceIndex,
  diagnostics: BloodDiagnosticsManager,
  outputChannel: vscode.OutputChannel,
): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('blood.restartServer', () => lsp.restart()),
    vscode.commands.registerCommand('blood.refreshIndex', async () => {
      await index.refreshWorkspace();
      const root = index.getRoot();
      if (root) {
        await diagnostics.refresh(root);
      }
    }),
    vscode.commands.registerCommand('blood.check', () =>
      runBloodCommand(['check'], outputChannel),
    ),
    vscode.commands.registerCommand('blood.test', () =>
      runBloodCommand(['test'], outputChannel),
    ),
    vscode.commands.registerCommand('blood.testOne', (name?: string) => {
      if (!name) {
        return runBloodCommand(['test'], outputChannel);
      }
      return runBloodCommand(['test', '--exact', '-k', name], outputChannel);
    }),
    vscode.commands.registerCommand('blood.run', () =>
      runBloodCommand(['run'], outputChannel),
    ),
    vscode.commands.registerCommand('blood.runCurrentFile', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== 'blood') {
        void vscode.window.showInformationMessage('Open a `.blood` script file first.');
        return;
      }
      const binary = resolveBloodBinary();
      if (!binary) {
        void vscode.window.showErrorMessage('Could not find `blood` CLI. Set `blood.executablePath`.');
        return;
      }
      if (editor.document.isDirty) {
        await editor.document.save();
      }
      const filePath = editor.document.uri.fsPath;
      const cwd = findBloodRoot(filePath) ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
      outputChannel.show(true);
      outputChannel.appendLine(`\n$ blood run ${filePath}`);
      const res = await runBlood(binary, ['run', filePath], cwd);
      if (res.stdout.trim()) outputChannel.appendLine(res.stdout.trimEnd());
      if (res.stderr.trim()) outputChannel.appendLine(res.stderr.trimEnd());
      if (res.exitCode !== 0) outputChannel.appendLine(`[exited with code ${res.exitCode}]`);
    }),
    vscode.commands.registerCommand('blood.lint', () =>
      runBloodCommand(['lint'], outputChannel),
    ),
    vscode.commands.registerCommand('blood.lintFix', async () => {
      await runBloodCommand(['lint', '--fix'], outputChannel);
      const active = vscode.window.activeTextEditor?.document.uri.fsPath;
      if (active) {
        await diagnostics.refresh(active);
      }
    }),
  ];
}
