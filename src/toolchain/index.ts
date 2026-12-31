import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

export function registerBloodToolchain(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const checkUpdate = async (silentIfCurrent = false) => {
    const binary = resolveBloodBinary();
    if (!binary) {
      if (!silentIfCurrent) {
        void vscode.window.showErrorMessage('Could not find `blood` CLI. Set `blood.executablePath`.');
      }
      return;
    }

    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const cwd =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      process.cwd();

    // `blood update --check` exits 0 = current, 1 = update available, 2 = error
    const res = await runBlood(binary, ['update', '--check'], cwd);
    if (res.exitCode === 0) {
      if (!silentIfCurrent) {
        void vscode.window.showInformationMessage('Your Blood CLI toolchain is up to date.');
      }
      return;
    }

    if (res.exitCode === 1) {
      const choice = await vscode.window.showInformationMessage(
        `A Blood toolchain update is available. ${res.stdout.trim()}`.trim(),
        'Run blood update',
        'Open Upgrade Guide',
      );
      if (choice === 'Run blood update') {
        outputChannel.show(true);
        outputChannel.appendLine('\n$ blood update');
        const upd = await runBlood(binary, ['update'], cwd);
        if (upd.stdout.trim()) outputChannel.appendLine(upd.stdout.trimEnd());
        if (upd.stderr.trim()) outputChannel.appendLine(upd.stderr.trimEnd());
      } else if (choice === 'Open Upgrade Guide') {
        await vscode.commands.executeCommand('blood.openGuide', 'upgrading');
      }
      return;
    }

    if (!silentIfCurrent) {
      outputChannel.appendLine(`[blood-update] ${res.stderr.trim() || res.stdout.trim()}`);
      void vscode.window.showWarningMessage('Could not check for Blood updates. See Output → Blood.');
    }
  };

  if (vscode.workspace.getConfiguration('blood').get<boolean>('update.checkOnStartup', false)) {
    void checkUpdate(true);
  }

  return [
    vscode.commands.registerCommand('blood.checkUpdate', () => checkUpdate(false)),
  ];
}
