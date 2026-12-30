import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

const PACKAGE_FIELDS: Array<{ label: string; snippet: string; doc: string }> = [
  { label: 'name', snippet: 'name: "${1:my_pkg}"', doc: 'Package name.' },
  { label: 'version', snippet: 'version: "${1:0.1.0}"', doc: 'Semantic package version.' },
  { label: 'entry', snippet: 'entry: "${1:my_pkg.main}"', doc: 'Entry function (`namespace.fn`).' },
  { label: 'deps', snippet: 'deps: {\n    ${1:pkg}: "${2:^0.1.0}"\n}', doc: 'Package dependencies.' },
];

const WORKSPACE_FIELDS: Array<{ label: string; snippet: string; doc: string }> = [
  { label: 'members', snippet: 'members: [\n    "${1:pkg_a}"\n]', doc: 'Workspace member package directories.' },
];

export function registerBloodPackageSupport(outputChannel: vscode.OutputChannel): vscode.Disposable[] {
  const completions = vscode.languages.registerCompletionItemProvider(
    { scheme: 'file', pattern: '**/{package,workspace}.blood' },
    {
      provideCompletionItems(document) {
        const base = path.basename(document.uri.fsPath);
        const fields = base === 'workspace.blood' ? WORKSPACE_FIELDS : PACKAGE_FIELDS;
        return fields.map((f) => {
          const item = new vscode.CompletionItem(f.label, vscode.CompletionItemKind.Property);
          item.insertText = new vscode.SnippetString(f.snippet);
          item.documentation = new vscode.MarkdownString(f.doc);
          return item;
        });
      },
    },
  );

  const runPkg = async (args: string[]) => {
    const binary = resolveBloodBinary();
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    const root =
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!binary || !root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }
    outputChannel.show(true);
    outputChannel.appendLine(`\n$ blood pkg ${args.join(' ')}`);
    const res = await runBlood(binary, ['pkg', ...args], root);
    if (res.stdout.trim()) outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) outputChannel.appendLine(res.stderr.trimEnd());
  };

  return [
    completions,
    vscode.commands.registerCommand('blood.pkgAdd', async () => {
      const pkg = await vscode.window.showInputBox({
        prompt: 'Blood package name (e.g. json or pkg/ui)',
        placeHolder: 'package-name',
      });
      if (pkg?.trim()) await runPkg(['add', pkg.trim()]);
    }),
    vscode.commands.registerCommand('blood.pkgUpdate', () => runPkg(['update'])),
    vscode.commands.registerCommand('blood.pkgInfo', async () => {
      const pkg = await vscode.window.showInputBox({
        prompt: 'Package name to inspect (leave blank for current package)',
      });
      await runPkg(pkg?.trim() ? ['info', pkg.trim()] : ['info']);
    }),
  ];
}
