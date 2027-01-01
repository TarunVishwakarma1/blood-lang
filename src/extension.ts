import * as vscode from 'vscode';
import { registerBloodCopilotIntegrations } from './ai/copilot.js';
import { registerBloodAiHelpers } from './ai/index.js';
import { registerBloodCodeActions } from './codeActions/index.js';
import { registerBloodCodeLens } from './codelens/index.js';
import { registerBloodCommands } from './commands/index.js';
import { registerBloodCompletions } from './completions/index.js';
import { registerBloodDebug } from './debug/index.js';
import { BloodDiagnosticsManager } from './diagnostics/index.js';
import { BloodUnreachableDiagnostics } from './diagnostics/unreachableDiagnostics.js';
import { registerBloodEffectGraph } from './effects/callGraph.js';
import { registerBloodEffectTrace } from './effects/index.js';
import { registerBloodErrorLens } from './errorLens/index.js';
import { registerBloodFormatter } from './formatter/index.js';
import { registerBloodGuide } from './guide/index.js';
import { registerBloodHover } from './hover/index.js';
import { BloodWorkspaceIndex } from './index/workspaceIndex.js';
import { registerBloodInlayHints } from './inlayHints/index.js';
import { BloodLspManager } from './lsp/client.js';
import { registerBloodNotebooks } from './notebook/index.js';
import { registerBloodPackageCatalog } from './packageSupport/catalogView.js';
import { registerBloodPackageSupport } from './packageSupport/index.js';
import { registerBloodProfiling } from './profiling/index.js';
import { registerBloodReferences } from './references/index.js';
import { registerBloodRename } from './rename/index.js';
import { registerBloodSemanticTokens } from './semanticTokens/index.js';
import { registerBloodSignatureHelp } from './signatureHelp/index.js';
import { BloodTestController } from './testing/index.js';
import { registerBloodToolchain } from './toolchain/index.js';
import { BloodHotspotsProvider } from './views/hotspotsView.js';
import { registerBloodWizard } from './wizard/index.js';

let lspManager: BloodLspManager | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const outputChannel = vscode.window.createOutputChannel('Blood', { log: true });
  const index = new BloodWorkspaceIndex(outputChannel, context.globalStorageUri.fsPath);
  const diagnostics = new BloodDiagnosticsManager(outputChannel);
  const unreachable = new BloodUnreachableDiagnostics();
  const testController = new BloodTestController(outputChannel);
  const hotspots = new BloodHotspotsProvider();
  lspManager = new BloodLspManager(outputChannel);

  const watcher = vscode.workspace.createFileSystemWatcher('**/*.blood');
  let scanTimer: NodeJS.Timeout | undefined;
  const triggerRefresh = (uri: vscode.Uri) => {
    void index.refreshWorkspace(uri.fsPath);
    diagnostics.scheduleRefresh(uri.fsPath);
    unreachable.refreshWorkspace(uri.fsPath);
    void testController.discoverAll(uri.fsPath);
    void hotspots.refresh(uri.fsPath);
  };

  context.subscriptions.push(
    outputChannel,
    index,
    diagnostics,
    unreachable,
    testController,
    hotspots,
    lspManager,
    watcher,
    vscode.window.registerTreeDataProvider('bloodHotspots', hotspots),
    vscode.commands.registerCommand('blood.refreshHotspots', () => hotspots.refresh()),
    {
      dispose: () => {
        if (scanTimer) clearTimeout(scanTimer);
      },
    },
    diagnostics.onDidUpdate((summary) => lspManager?.setDiagnosticsSummary(summary)),
    ...registerBloodFormatter(),
    registerBloodCompletions(index),
    registerBloodSignatureHelp(index),
    registerBloodHover(index),
    registerBloodCodeActions(index),
    registerBloodCodeLens(index),
    registerBloodErrorLens(),
    registerBloodInlayHints(index),
    registerBloodSemanticTokens(index),
    registerBloodReferences(),
    registerBloodRename(),
    ...registerBloodGuide(),
    ...registerBloodEffectTrace(index, outputChannel),
    ...registerBloodEffectGraph(index),
    ...registerBloodProfiling(outputChannel),
    ...registerBloodToolchain(outputChannel),
    ...registerBloodDebug(outputChannel),
    ...registerBloodPackageSupport(outputChannel),
    ...registerBloodPackageCatalog(outputChannel),
    ...registerBloodWizard(outputChannel),
    ...registerBloodNotebooks(),
    ...registerBloodAiHelpers(index, context.extensionPath, outputChannel),
    ...registerBloodCopilotIntegrations(index, context.extensionPath),
    vscode.commands.registerCommand('blood.replayTest', (tok?: string) => testController.replayToken(tok)),
    vscode.commands.registerCommand('blood.testSeeds', () => testController.runWithSeeds()),
    vscode.commands.registerCommand('blood.traceTest', () => testController.traceTest()),
    ...registerBloodCommands(lspManager, index, diagnostics, outputChannel),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (doc.languageId === 'blood') {
        void index.refreshWorkspace(doc.uri.fsPath);
        diagnostics.scheduleRefresh(doc.uri.fsPath, 100);
        unreachable.refreshDocument(doc);
        void testController.discoverAll(doc.uri.fsPath);
        void hotspots.refresh(doc.uri.fsPath);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === 'blood' && event.contentChanges.length > 0) {
        unreachable.updateDocument(event.document);
        if (scanTimer) clearTimeout(scanTimer);
        scanTimer = setTimeout(() => {
          index.updateDocument(event.document);
        }, 120);
        if (vscode.workspace.getConfiguration('blood').get<boolean>('diagnostics.live', true)) {
          diagnostics.scheduleRefresh(event.document.uri.fsPath, 600, true);
        }
      }
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.languageId === 'blood') {
        void index.refreshWorkspace(doc.uri.fsPath);
        diagnostics.scheduleRefresh(doc.uri.fsPath, 100);
        unreachable.refreshDocument(doc);
        void testController.discoverAll(doc.uri.fsPath);
        void hotspots.refresh(doc.uri.fsPath);
      }
    }),
    watcher.onDidCreate(triggerRefresh),
    watcher.onDidDelete(triggerRefresh),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration('blood.executablePath') ||
        event.affectsConfiguration('blood.lsp.enabled') ||
        event.affectsConfiguration('blood.lsp.trace')
      ) {
        void lspManager?.restart();
      }
      if (event.affectsConfiguration('blood.diagnostics.enabled')) {
        const active = vscode.window.activeTextEditor?.document.uri.fsPath;
        if (active) {
          diagnostics.scheduleRefresh(active, 50);
        }
      }
    }),
  );

  const activeDoc = vscode.window.activeTextEditor?.document;
  outputChannel.appendLine('[blood] extension activated (v0.8.0)');

  // Fire heavy indexing/discovery only in the background (and skip test/hotspot scan until a .blood file is open)
  void lspManager.start();
  if (activeDoc?.languageId === 'blood') {
    void index.refreshWorkspace(activeDoc.uri.fsPath);
    void testController.discoverAll(activeDoc.uri.fsPath);
    void hotspots.refresh(activeDoc.uri.fsPath);
    diagnostics.scheduleRefresh(activeDoc.uri.fsPath, 50);
    unreachable.refreshDocument(activeDoc);
  }
}

export async function deactivate(): Promise<void> {
  if (lspManager) {
    await lspManager.stop();
    lspManager = undefined;
  }
}
