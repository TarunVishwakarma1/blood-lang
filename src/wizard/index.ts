import * as path from 'node:path';
import * as vscode from 'vscode';
import { resolveBloodBinary, runBlood } from '../bloodCli.js';

export function registerBloodWizard(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const newProject = async () => {
    const binary = resolveBloodBinary();
    if (!binary) {
      void vscode.window.showErrorMessage('Could not find `blood` CLI. Set `blood.executablePath`.');
      return;
    }

    const kind = await vscode.window.showQuickPick(
      [
        { label: 'Application', description: 'Executable package (`blood new`)', flag: '' },
        { label: 'Library', description: 'Reusable library (`blood new --lib`)', flag: '--lib' },
        { label: 'Workspace', description: 'Multi-package workspace (`blood new --workspace`)', flag: '--workspace' },
      ],
      { placeHolder: 'What kind of Blood project do you want to create?' },
    );
    if (!kind) return;

    const name = await vscode.window.showInputBox({
      prompt: 'Project folder & package name',
      placeHolder: 'my_app',
      validateInput: (v) =>
        /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(v.trim())
          ? undefined
          : 'Use ASCII letters, digits, `_`, or `-` starting with a letter or `_`.',
    });
    if (!name?.trim()) return;

    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: 'Create Blood Project Here',
    });
    if (!picked || picked.length === 0) return;

    const parentDir = picked[0].fsPath;
    const targetDir = path.join(parentDir, name.trim());
    const args = ['new', name.trim()];
    if (kind.flag) args.push(kind.flag);

    outputChannel.show(true);
    outputChannel.appendLine(`\n$ blood ${args.join(' ')}  (in ${parentDir})`);
    const res = await runBlood(binary, args, parentDir);
    if (res.stdout.trim()) outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) outputChannel.appendLine(res.stderr.trimEnd());
    if (res.exitCode !== 0) {
      void vscode.window.showErrorMessage('Failed to create Blood project. See Output → Blood.');
      return;
    }

    const openChoice = await vscode.window.showInformationMessage(
      `Created ${kind.label.toLowerCase()} at ${targetDir}.`,
      'Open Folder',
      'Open in New Window',
    );
    if (openChoice === 'Open Folder') {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetDir), false);
    } else if (openChoice === 'Open in New Window') {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(targetDir), true);
    }
  };

  return [
    vscode.commands.registerCommand('blood.newProject', newProject),
  ];
}
