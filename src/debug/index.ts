import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

export function registerBloodDebug(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const cmd = vscode.commands.registerCommand('blood.debug', async () => {
    const binary = resolveBloodBinary();
    if (!binary) {
      void vscode.window.showErrorMessage('Could not find `blood` CLI. Set `blood.executablePath`.');
      return;
    }

    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const root =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }

    const exeSuffix = process.platform === 'win32' ? '.exe' : '';
    const outBin = path.join(root, `.blood-debug-bin${exeSuffix}`);
    outputChannel.show(true);
    outputChannel.appendLine(`\n$ blood build --dev --symbols -o ${outBin}`);

    const buildRes = await runBlood(binary, ['build', '--dev', '--symbols', '-o', outBin], root);
    if (buildRes.stdout.trim()) outputChannel.appendLine(buildRes.stdout.trimEnd());
    if (buildRes.stderr.trim()) outputChannel.appendLine(buildRes.stderr.trimEnd());
    if (buildRes.exitCode !== 0) {
      void vscode.window.showErrorMessage('Blood debug build failed. Check Output → Blood.');
      return;
    }

    const hasCodeLldb = Boolean(vscode.extensions.getExtension('vadimcn.vscode-lldb'));
    const hasCppTools = Boolean(vscode.extensions.getExtension('ms-vscode.cpptools'));

    if (!hasCodeLldb && !hasCppTools) {
      const choice = await vscode.window.showInformationMessage(
        `Built debug binary at ${outBin}. Install CodeLLDB (vadimcn.vscode-lldb) to step/breakpoint inside VS Code.`,
        'Copy lldb command',
      );
      if (choice === 'Copy lldb command') {
        await vscode.env.clipboard.writeText(`lldb "${outBin}"`);
        void vscode.window.showInformationMessage('Copied `lldb` command to clipboard.');
      }
      return;
    }

    const folder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(root));
    const debugConfig: vscode.DebugConfiguration = hasCodeLldb
      ? {
          name: 'Debug Blood Binary',
          type: 'lldb',
          request: 'launch',
          program: outBin,
          cwd: root,
          args: [],
        }
      : {
          name: 'Debug Blood Binary',
          type: 'cppdbg',
          request: 'launch',
          program: outBin,
          cwd: root,
          args: [],
          MIMode: process.platform === 'darwin' ? 'lldb' : 'gdb',
        };

    await vscode.debug.startDebugging(folder, debugConfig);
  });

  return [cmd];
}
