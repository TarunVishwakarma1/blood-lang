import * as vscode from 'vscode';
import {
  LanguageClient,
  type LanguageClientOptions,
  type ServerOptions,
  Trace,
  TransportKind,
} from 'vscode-languageclient/node';
import { resolveBloodBinary } from '../bloodCli.js';
import type { DiagnosticSummary } from '../diagnostics/index.js';

export class BloodLspManager implements vscode.Disposable {
  private client: LanguageClient | undefined;
  private readonly outputChannel: vscode.LogOutputChannel;
  private readonly statusBar: vscode.StatusBarItem;
  private running = false;
  private lastSummary: DiagnosticSummary = { errors: 0, warnings: 0 };

  constructor(outputChannel: vscode.LogOutputChannel) {
    this.outputChannel = outputChannel;
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.statusBar.name = 'Blood Language Server';
    this.statusBar.command = 'blood.restartServer';
    this.updateStatusBar();
  }

  public setDiagnosticsSummary(summary: DiagnosticSummary): void {
    this.lastSummary = summary;
    this.updateStatusBar();
  }

  private updateStatusBar(): void {
    if (!this.running) {
      return;
    }
    const { errors, warnings } = this.lastSummary;
    if (errors === 0 && warnings === 0) {
      this.statusBar.text = '$(check) Blood';
      this.statusBar.tooltip = 'Blood LSP running — no errors or warnings. Click to restart.';
    } else {
      const parts: string[] = [];
      if (errors > 0) parts.push(`$(error) ${errors}`);
      if (warnings > 0) parts.push(`$(warning) ${warnings}`);
      parts.push('Blood');
      this.statusBar.text = parts.join(' ');
      this.statusBar.tooltip = `Blood: ${errors} error(s), ${warnings} warning(s). Click to restart LSP.`;
    }
    this.statusBar.show();
  }

  public async start(): Promise<void> {
    const config = vscode.workspace.getConfiguration('blood');
    const enabled = config.get<boolean>('lsp.enabled', true);

    if (!enabled) {
      this.running = false;
      this.statusBar.text = '$(circle-slash) Blood';
      this.statusBar.tooltip = 'Blood LSP is disabled via blood.lsp.enabled.';
      this.statusBar.show();
      return;
    }

    const binary = resolveBloodBinary();
    if (!binary) {
      this.running = false;
      this.statusBar.text = '$(warning) Blood';
      this.statusBar.tooltip = 'Could not locate `blood` CLI. Set `blood.executablePath`.';
      this.statusBar.show();
      void vscode.window.showWarningMessage(
        'Blood extension: could not find `blood` CLI. Set `blood.executablePath` in settings.',
      );
      return;
    }

    const serverOptions: ServerOptions = {
      run: { command: binary, args: ['lsp', '--stdio'], transport: TransportKind.stdio },
      debug: { command: binary, args: ['lsp', '--stdio'], transport: TransportKind.stdio },
    };

    const clientOptions: LanguageClientOptions = {
      documentSelector: [{ scheme: 'file', language: 'blood' }],
      outputChannel: this.outputChannel,
      synchronize: {
        fileEvents: vscode.workspace.createFileSystemWatcher('**/*.blood'),
      },
    };

    this.client = new LanguageClient(
      'blood-lsp',
      'Blood Language Server',
      serverOptions,
      clientOptions,
    );

    const traceSetting = config.get<string>('lsp.trace', 'off');
    const trace =
      traceSetting === 'verbose'
        ? Trace.Verbose
        : traceSetting === 'messages'
          ? Trace.Messages
          : Trace.Off;

    this.running = false;
    this.statusBar.text = '$(sync~spin) Blood';
    this.statusBar.tooltip = `Starting ${binary} lsp --stdio...`;
    this.statusBar.show();

    try {
      await this.client.setTrace(trace);
      await this.client.start();
      this.running = true;
      this.outputChannel.appendLine(`[blood-lsp] running (${binary} lsp --stdio)`);
      this.updateStatusBar();
    } catch (err) {
      this.running = false;
      const message = err instanceof Error ? err.message : String(err);
      this.outputChannel.appendLine(`[blood-lsp] failed to start: ${message}`);
      this.statusBar.text = '$(error) Blood';
      this.statusBar.tooltip = `Blood LSP failed to start: ${message}`;
      void vscode.window.showErrorMessage(`Blood LSP failed to start: ${message}`);
    }
  }

  public async stop(): Promise<void> {
    this.running = false;
    if (!this.client) {
      return;
    }
    const current = this.client;
    this.client = undefined;
    await current.stop();
  }

  public async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  public dispose(): void {
    void this.stop();
    this.statusBar.dispose();
  }
}
