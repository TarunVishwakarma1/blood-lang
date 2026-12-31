import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';
import { findEnclosingBlock } from '../index/tokenSearch.js';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';
import {
  buildAiRulesMarkdown,
  buildCursorRulesMdc,
  buildDiagnosticFixPrompt,
  buildProjectSummaryMarkdown,
} from './contextBuilder.js';

const CODE_TO_GUIDE: Record<string, string> = {
  unhandled_failure: 'effects',
  service_wiring: 'effects',
  effect_kind_mismatch: 'effects',
  invalid_error_type: 'effects',
  extra_struct_field: 'language',
  type_mismatch: 'language',
  unused_needs: 'effects',
  unreachable_code: 'effects',
};

export interface CopyFixPromptArgs {
  uri: string;
  line: number;
  code: string;
  message: string;
}

export function registerBloodAiHelpers(
  index: BloodWorkspaceIndex,
  extensionPath: string,
  outputChannel: vscode.OutputChannel,
): vscode.Disposable[] {
  const getRoot = (): string | undefined => {
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    return (
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath
    );
  };

  const generateAiRules = async () => {
    const root = getRoot();
    if (!root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }

    const picked = await vscode.window.showQuickPick(
      [
        { label: 'All (AGENTS.md + Copilot + Cursor)', target: 'all' },
        { label: 'AGENTS.md', description: 'Antigravity, Codex, Claude Code, OpenCode', target: 'agents' },
        { label: '.github/copilot-instructions.md', description: 'GitHub Copilot', target: 'copilot' },
        { label: '.cursor/rules/blood.mdc', description: 'Cursor', target: 'cursor' },
      ],
      { placeHolder: 'Which AI rules file(s) do you want to generate?' },
    );
    if (!picked) return;

    const binary = resolveBloodBinary();
    let compilerVersion: string | undefined;
    if (binary) {
      const vRes = await runBlood(binary, ['-V'], root);
      if (vRes.exitCode === 0) compilerVersion = vRes.stdout.trim();
    }

    const manifestPath = path.join(root, 'package.blood');
    const manifestSnippet = fs.existsSync(manifestPath)
      ? fs.readFileSync(manifestPath, 'utf8')
      : undefined;
    const nameMatch = manifestSnippet?.match(/\bname\s*:\s*"([^"]+)"/);
    const entryMatch = manifestSnippet?.match(/\bentry\s*:\s*"([^"]+)"/);

    const md = buildAiRulesMarkdown({
      packageName: nameMatch?.[1] ?? path.basename(root),
      entry: entryMatch?.[1],
      manifestSnippet,
      symbols: index.getWorkspaceSymbols().map((s) => ({ name: s.name, sig: s.sig, kind: s.kind })),
      compilerVersion,
    });

    const written: string[] = [];
    const writeFile = (rel: string, content: string) => {
      const dst = path.join(root, rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.writeFileSync(dst, content, 'utf8');
      written.push(rel);
    };

    if (picked.target === 'all' || picked.target === 'agents') writeFile('AGENTS.md', md);
    if (picked.target === 'all' || picked.target === 'copilot') writeFile('.github/copilot-instructions.md', md);
    if (picked.target === 'all' || picked.target === 'cursor') writeFile('.cursor/rules/blood.mdc', buildCursorRulesMdc(md));

    void vscode.window.showInformationMessage(`Generated ${written.join(', ')} for AI assistants.`);
  };

  const copyAiContext = async () => {
    const root = getRoot();
    if (!root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }

    const binary = resolveBloodBinary();
    let compilerVersion: string | undefined;
    if (binary) {
      const vRes = await runBlood(binary, ['-V'], root);
      if (vRes.exitCode === 0) compilerVersion = vRes.stdout.trim();
    }

    const manifestPath = path.join(root, 'package.blood');
    const manifestText = fs.existsSync(manifestPath)
      ? fs.readFileSync(manifestPath, 'utf8')
      : undefined;
    const nameMatch = manifestText?.match(/\bname\s*:\s*"([^"]+)"/);

    const diagnostics: Array<{ file: string; line: number; severity: string; code?: string; message: string }> = [];
    for (const [uri, list] of vscode.languages.getDiagnostics()) {
      if (!uri.fsPath.endsWith('.blood')) continue;
      const rel = path.relative(root, uri.fsPath).replaceAll(path.sep, '/');
      for (const d of list) {
        diagnostics.push({
          file: rel,
          line: d.range.start.line + 1,
          severity: d.severity === vscode.DiagnosticSeverity.Error
            ? 'error'
            : d.severity === vscode.DiagnosticSeverity.Warning
              ? 'warning'
              : 'hint',
          code: typeof d.code === 'string' ? d.code : undefined,
          message: d.message,
        });
      }
    }

    const summary = buildProjectSummaryMarkdown({
      packageName: nameMatch?.[1] ?? path.basename(root),
      compilerVersion,
      manifestText,
      symbols: index.getWorkspaceSymbols().map((s) => ({ name: s.name, sig: s.sig })),
      diagnostics,
    });

    await vscode.env.clipboard.writeText(summary);
    void vscode.window.showInformationMessage(
      `Copied compact Blood project context (${summary.length} chars) to clipboard.`,
    );
  };

  const copyAiFixPrompt = async (args?: CopyFixPromptArgs) => {
    let targetUri: vscode.Uri | undefined;
    let line = 0;
    let code = '';
    let message = '';

    if (args) {
      targetUri = vscode.Uri.parse(args.uri);
      line = args.line;
      code = args.code;
      message = args.message;
    } else {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      targetUri = editor.document.uri;
      const curLine = editor.selection.active.line;
      const diags = vscode.languages.getDiagnostics(targetUri);
      const hit = diags.find((d) => d.range.start.line === curLine) ?? diags[0];
      if (!hit) {
        void vscode.window.showInformationMessage('No diagnostics found in this file.');
        return;
      }
      line = hit.range.start.line;
      code = typeof hit.code === 'string' ? hit.code : '';
      message = hit.message;
    }

    const doc = await vscode.workspace.openTextDocument(targetUri);
    const text = doc.getText();
    const block = findEnclosingBlock(text, line);
    const enclosingFn = text.split(/\r?\n/).slice(block.startLine, block.endLine + 1).join('\n');

    const root = findBloodRoot(doc.uri.fsPath);
    const relFile = root ? path.relative(root, doc.uri.fsPath).replaceAll(path.sep, '/') : path.basename(doc.uri.fsPath);

    // Try looking up callee signature mentioned in diagnostic message
    let calleeSig: string | undefined;
    const btMatch = message.match(/`([a-zA-Z_][a-zA-Z0-9_.]*)`/);
    if (btMatch) {
      const sym = index.getSymbol(btMatch[1]) ?? index.resolveSymbolBySuffix(btMatch[1]);
      if (sym) calleeSig = sym.sig;
    }

    const guideTopic = CODE_TO_GUIDE[code];
    let guideExcerpt: string | undefined;
    const binary = resolveBloodBinary();
    if (binary && guideTopic) {
      const gRes = await runBlood(binary, ['guide', guideTopic, '--json'], root ?? process.cwd());
      try {
        const parsed = JSON.parse(gRes.stdout) as { text?: string };
        if (parsed.text) guideExcerpt = parsed.text.slice(0, 1200);
      } catch {
        // ignore
      }
    }

    const prompt = buildDiagnosticFixPrompt({
      code,
      message,
      file: relFile,
      line: line + 1,
      enclosingFn,
      guideTopic,
      guideExcerpt,
      calleeSig,
    });

    await vscode.env.clipboard.writeText(prompt);
    void vscode.window.showInformationMessage('Copied Blood AI fix prompt to clipboard.');
  };

  const copyMcpConfig = async () => {
    const serverScript = path.join(extensionPath, 'dist', 'mcp-server.js');
    const binary = resolveBloodBinary() ?? 'blood';
    const config = JSON.stringify(
      {
        mcpServers: {
          blood: {
            command: 'node',
            args: [serverScript],
            env: {
              BLOOD_BIN: binary,
            },
          },
        },
      },
      null,
      2,
    );
    await vscode.env.clipboard.writeText(config);
    outputChannel.show(true);
    outputChannel.appendLine('\n=== Blood MCP Server Config (copied to clipboard) ===\n' + config);
    void vscode.window.showInformationMessage(
      'Copied Blood MCP server config (`mcp.json`) to clipboard for Antigravity, Cursor, Claude Code, or Codex.',
    );
  };

  return [
    vscode.commands.registerCommand('blood.generateAiRules', generateAiRules),
    vscode.commands.registerCommand('blood.copyAiContext', copyAiContext),
    vscode.commands.registerCommand('blood.copyAiFixPrompt', copyAiFixPrompt),
    vscode.commands.registerCommand('blood.copyMcpConfig', copyMcpConfig),
  ];
}
