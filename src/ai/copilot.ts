import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

type AnyVscode = {
  lm?: {
    registerTool?: (
      name: string,
      tool: {
        invoke: (
          options: { input?: Record<string, unknown> },
          token: vscode.CancellationToken,
        ) => Promise<{ content: Array<{ value: string }> }>;
      },
    ) => vscode.Disposable;
    registerMcpServerDefinitionProvider?: (
      id: string,
      provider: {
        provideMcpServerDefinitions: () => unknown[];
      },
    ) => vscode.Disposable;
    LanguageModelToolResult?: new (parts: unknown[]) => unknown;
    LanguageModelTextPart?: new (value: string) => unknown;
  };
  McpStdioServerDefinition?: new (
    label: string,
    command: string,
    args?: string[],
    env?: Record<string, string>,
  ) => unknown;
  chat?: {
    createChatParticipant?: (
      id: string,
      handler: (
        request: { prompt: string; command?: string },
        context: unknown,
        stream: { markdown: (text: string) => void },
        token: vscode.CancellationToken,
      ) => Promise<void>,
    ) => { iconPath?: vscode.Uri; dispose: () => void };
  };
};

/**
 * Registers VS Code-native AI integrations when supported by the host editor:
 * - MCP Server Definition Provider (`dist/mcp-server.js`)
 * - Language Model Tools (`blood_check`, `blood_guide`, `blood_show`, `blood_test`)
 * - `@blood` Chat Participant grounded in Blood's real CLI docs & diagnostics
 */
export function registerBloodCopilotIntegrations(
  index: BloodWorkspaceIndex,
  extensionPath: string,
): vscode.Disposable[] {
  const disposables: vscode.Disposable[] = [];
  const api = vscode as unknown as AnyVscode;

  const getCwd = (): string => {
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    return (
      (active ? findBloodRoot(active) : undefined) ??
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ??
      process.cwd()
    );
  };

  // 1. Register MCP server definition provider (VS Code 1.99+)
  if (
    typeof api.lm?.registerMcpServerDefinitionProvider === 'function' &&
    typeof api.McpStdioServerDefinition === 'function'
  ) {
    const McpDef = api.McpStdioServerDefinition;
    const serverScript = path.join(extensionPath, 'dist', 'mcp-server.js');
    try {
      disposables.push(
        api.lm.registerMcpServerDefinitionProvider('blood-toolkit-mcp', {
          provideMcpServerDefinitions: () => {
            const binary = resolveBloodBinary() ?? 'blood';
            return [new McpDef('Blood Toolkit', 'node', [serverScript], { BLOOD_BIN: binary })];
          },
        }),
      );
    } catch {
      // host does not declare mcpServerDefinitionProviders support
    }
  }

  // 2. Register Language Model Tools for Copilot Agent Mode
  if (
    typeof api.lm?.registerTool === 'function' &&
    typeof api.lm?.LanguageModelToolResult === 'function' &&
    typeof api.lm?.LanguageModelTextPart === 'function'
  ) {
    const ResultCtor = api.lm.LanguageModelToolResult;
    const TextCtor = api.lm.LanguageModelTextPart;
    const wrap = (text: string) => new ResultCtor([new TextCtor(text)]) as { content: Array<{ value: string }> };

    const addTool = (
      name: string,
      fn: (input: Record<string, unknown>) => Promise<string>,
    ) => {
      try {
        const d = api.lm!.registerTool!(name, {
          invoke: async (options) => wrap(await fn(options.input ?? {})),
        });
        disposables.push(d);
      } catch {
        // ignore if tool name isn't contributed in older hosts
      }
    };

    addTool('blood_check', async () => {
      const bin = resolveBloodBinary();
      if (!bin) return 'Blood CLI not found.';
      const res = await runBlood(bin, ['check', '--json', '--all-errors'], getCwd());
      return res.stdout.trim() || res.stderr.trim();
    });

    addTool('blood_guide', async (input) => {
      const bin = resolveBloodBinary();
      if (!bin) return 'Blood CLI not found.';
      const topic = typeof input.topic === 'string' && input.topic.trim() ? input.topic.trim() : 'overview';
      const res = await runBlood(bin, ['guide', topic, '--json'], getCwd());
      return res.stdout.trim() || res.stderr.trim();
    });

    addTool('blood_show', async (input) => {
      const bin = resolveBloodBinary();
      if (!bin) return 'Blood CLI not found.';
      const symbol = typeof input.symbol === 'string' ? input.symbol.trim() : '';
      if (!symbol) return 'Provide a `symbol` argument (e.g. `std.sys.Stdio`).';
      const res = await runBlood(bin, ['show', '--json', symbol], getCwd());
      return res.stdout.trim() || res.stderr.trim();
    });

    addTool('blood_test', async (input) => {
      const bin = resolveBloodBinary();
      if (!bin) return 'Blood CLI not found.';
      const args = ['test', '--json'];
      if (input.list) args.push('--list');
      if (typeof input.filter === 'string' && input.filter.trim()) {
        args.push('-k', input.filter.trim());
      }
      const res = await runBlood(bin, args, getCwd());
      return res.stdout.trim() || res.stderr.trim();
    });
  }

  // 3. Register `@blood` Chat Participant (grounded in blood guide, show, and active diagnostics)
  if (typeof api.chat?.createChatParticipant === 'function') {
    try {
      const participant = api.chat.createChatParticipant(
        'blood-toolkit.blood',
        async (request, _context, stream) => {
          const bin = resolveBloodBinary();
          if (!bin) {
            stream.markdown('Could not locate the `blood` CLI. Set `blood.executablePath` in settings.');
            return;
          }
          const cwd = getCwd();
          const prompt = request.prompt.trim();

          if (request.command === 'check' || /\bcheck\b/i.test(prompt)) {
            const res = await runBlood(bin, ['check', '--all-errors'], cwd);
            stream.markdown(`\`\`\`text\n${(res.stdout || res.stderr).trim()}\n\`\`\``);
            return;
          }

          if (request.command === 'show' || /\bstd\.[a-zA-Z0-9_.]+\b/.test(prompt)) {
            const m = prompt.match(/\b(std\.[a-zA-Z0-9_.]+)\b/) ?? [undefined, prompt.split(/\s+/)[0]];
            const sym = m[1];
            if (sym) {
              const res = await runBlood(bin, ['show', sym], cwd);
              if (res.stdout.trim()) {
                stream.markdown(`\`\`\`blood\n${res.stdout.trim()}\n\`\`\``);
                return;
              }
            }
          }

          if (request.command === 'guide' || /\b(effect|error|fail|need|try|catch|own|borrow|mut|move|linear|pkg|package|test|fuzz)\b/i.test(prompt)) {
            const topic = /\b(own|borrow|mut|move|linear)\b/i.test(prompt)
              ? 'ownership'
              : /\b(pkg|package|manifest|grant|cap)\b/i.test(prompt)
                ? 'packages'
                : /\b(test|fuzz)\b/i.test(prompt)
                  ? 'testing'
                  : /\b(effect|error|fail|need|try|catch)\b/i.test(prompt)
                    ? 'effects'
                    : 'overview';
            const res = await runBlood(bin, ['guide', topic, '--json'], cwd);
            try {
              const parsed = JSON.parse(res.stdout) as { text?: string };
              if (parsed.text) {
                stream.markdown(parsed.text);
                return;
              }
            } catch {
              // fallback below
            }
          }

          // Default: show active diagnostics + workspace symbol summary + guide overview
          const active = vscode.window.activeTextEditor;
          const sections: string[] = [];
          if (active?.document.languageId === 'blood') {
            const diags = vscode.languages.getDiagnostics(active.document.uri);
            if (diags.length > 0) {
              sections.push('### Active Diagnostics');
              for (const d of diags.slice(0, 10)) {
                sections.push(`- Line ${d.range.start.line + 1}: ${d.message.split(/\r?\n/)[0]}`);
              }
            }
          }

          const syms = index.getWorkspaceSymbols().slice(0, 20);
          if (syms.length > 0) {
            sections.push('### Workspace Symbols');
            for (const s of syms) sections.push(`- \`${s.sig}\``);
          }

          sections.push(
            '### Try asking',
            '- `@blood /guide effects` — effects, `needs`/`fails`, `try`/`catch`',
            '- `@blood /show std.sys.Stdio` — exact service definition & ops',
            '- `@blood /check` — run `blood check --all-errors`',
          );
          stream.markdown(sections.join('\n'));
        },
      );
      participant.iconPath = vscode.Uri.file(path.join(extensionPath, 'icons', 'blood.png'));
      disposables.push(participant);
    } catch {
      // ignore if chat API unavailable
    }
  }

  return disposables;
}
