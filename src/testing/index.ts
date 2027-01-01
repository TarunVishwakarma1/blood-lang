import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

interface BloodTestChoice {
  name: string;
  path?: string;
  refusal?: string;
  cached?: boolean;
  replay?: string;
  observation?: {
    stop?: string;
    detail?: string;
    seed?: number | null;
    rerun?: string;
    stdout?: string;
    stderr?: string;
  } | null;
}

interface BloodTestJson {
  ok?: boolean;
  passed?: number;
  failed?: number;
  replay?: string;
  choices?: BloodTestChoice[];
}

function findTestLine(absFile: string, fullName: string): number {
  const shortName = fullName.split('.').pop() ?? fullName;
  try {
    const lines = fs.readFileSync(absFile, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^\s*test\s+"([^"]+)"/);
      if (m && (m[1] === shortName || m[1] === fullName)) {
        return i;
      }
    }
  } catch {
    // ignore
  }
  return 0;
}

export class BloodTestController implements vscode.Disposable {
  private readonly controller: vscode.TestController;
  private readonly outputChannel: vscode.OutputChannel;
  private lastReplayToken: string | undefined;

  constructor(outputChannel: vscode.OutputChannel) {
    this.outputChannel = outputChannel;
    this.controller = vscode.tests.createTestController('bloodTests', 'Blood Tests');

    this.controller.resolveHandler = async (item) => {
      if (!item) {
        await this.discoverAll();
      }
    };

    this.controller.refreshHandler = async () => {
      await this.discoverAll();
    };

    this.controller.createRunProfile(
      'Run Blood Tests',
      vscode.TestRunProfileKind.Run,
      (request, token) => this.runTests(request, token, false),
      true,
    );

    this.controller.createRunProfile(
      'Fuzz Blood Tests (100 trials)',
      vscode.TestRunProfileKind.Debug,
      (request, token) => this.runTests(request, token, true),
      false,
    );
  }

  public getLastReplayToken(): string | undefined {
    return this.lastReplayToken;
  }

  public async replayToken(tokenArg?: string): Promise<void> {
    const binary = resolveBloodBinary();
    const root = this.getRoot();
    if (!binary || !root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }

    const token = tokenArg?.trim() || await vscode.window.showInputBox({
      prompt: 'Enter Blood test --replay token',
      value: this.lastReplayToken ?? '',
      placeHolder: 'replay token from failing fuzz test',
    });
    if (!token?.trim()) return;

    this.outputChannel.show(true);
    this.outputChannel.appendLine(`\n$ blood test --replay ${token.trim()}`);
    const res = await runBlood(binary, ['test', '--replay', token.trim()], root);
    if (res.stdout.trim()) this.outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) this.outputChannel.appendLine(res.stderr.trimEnd());
  }

  public async runWithSeeds(): Promise<void> {
    const binary = resolveBloodBinary();
    const root = this.getRoot();
    if (!binary || !root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }
    const countStr = await vscode.window.showInputBox({
      prompt: 'Number of deterministic simulation seeds to run (`blood test --seeds N`)',
      value: '50',
      validateInput: (v) => (/^\d+$/.test(v.trim()) && Number(v) > 0 ? undefined : 'Enter a positive integer'),
    });
    if (!countStr) return;

    this.outputChannel.show(true);
    this.outputChannel.appendLine(`\n$ blood test --seeds ${countStr.trim()}`);
    const res = await runBlood(binary, ['test', '--seeds', countStr.trim()], root);
    if (res.stdout.trim()) this.outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) this.outputChannel.appendLine(res.stderr.trimEnd());
  }

  public async traceTest(): Promise<void> {
    const binary = resolveBloodBinary();
    const root = this.getRoot();
    if (!binary || !root) {
      void vscode.window.showErrorMessage('Open a Blood package first.');
      return;
    }
    const target = await vscode.window.showInputBox({
      prompt: 'Test name or replay token to trace (`blood test --trace`)',
      value: this.lastReplayToken ?? '',
      placeHolder: 'hello.greets',
    });
    if (!target?.trim()) return;

    this.outputChannel.show(true);
    this.outputChannel.appendLine(`\n$ blood test --trace ${target.trim()}`);
    const res = await runBlood(binary, ['test', '--trace', target.trim()], root);
    if (res.stdout.trim()) this.outputChannel.appendLine(res.stdout.trimEnd());
    if (res.stderr.trim()) this.outputChannel.appendLine(res.stderr.trimEnd());
  }

  private getRoot(): string | undefined {
    const active = vscode.window.activeTextEditor?.document.uri.fsPath;
    if (active) {
      const r = findBloodRoot(active);
      if (r) return r;
    }
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const r = findBloodRoot(folder.uri.fsPath);
      if (r) return r;
    }
    return undefined;
  }

  public async discoverAll(hintPath?: string): Promise<void> {
    const binary = resolveBloodBinary();
    const root = hintPath ? findBloodRoot(hintPath) ?? this.getRoot() : this.getRoot();
    if (!binary || !root) return;

    const result = await runBlood(binary, ['test', '--list', '--json'], root);
    if (!result.stdout.trim()) return;

    try {
      const parsed = JSON.parse(result.stdout) as BloodTestJson;
      this.controller.items.replace([]);

      const fileItems = new Map<string, vscode.TestItem>();
      for (const choice of parsed.choices ?? []) {
        const relPath = choice.path || 'tests';
        const absFile = path.isAbsolute(relPath) ? relPath : path.join(root, relPath);

        let fileItem = fileItems.get(absFile);
        if (!fileItem) {
          fileItem = this.controller.createTestItem(
            `file:${absFile}`,
            path.relative(root, absFile),
            vscode.Uri.file(absFile),
          );
          fileItems.set(absFile, fileItem);
          this.controller.items.add(fileItem);
        }

        const line = findTestLine(absFile, choice.name);
        const testItem = this.controller.createTestItem(
          choice.name,
          choice.name,
          vscode.Uri.file(absFile),
        );
        testItem.range = new vscode.Range(line, 0, line, 0);
        fileItem.children.add(testItem);
      }
    } catch (err) {
      this.outputChannel.appendLine(
        `[blood-test] failed to parse --list JSON: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async runTests(
    request: vscode.TestRunRequest,
    token: vscode.CancellationToken,
    fuzz: boolean,
  ): Promise<void> {
    const run = this.controller.createTestRun(request);
    const binary = resolveBloodBinary();
    const root = this.getRoot();

    if (!binary || !root) {
      run.end();
      return;
    }

    const targets: vscode.TestItem[] = [];
    const collect = (item: vscode.TestItem) => {
      if (item.children.size > 0) {
        item.children.forEach((child) => collect(child));
      } else {
        targets.push(item);
      }
    };

    if (request.include) {
      request.include.forEach((item) => collect(item));
    } else {
      this.controller.items.forEach((item) => collect(item));
    }

    for (const t of targets) run.started(t);

    if (token.isCancellationRequested) {
      run.end();
      return;
    }

    const args = ['test', '--json'];
    if (fuzz) {
      const trials = vscode.workspace
        .getConfiguration('blood')
        .get<number>('test.fuzzTrials', 100);
      args.push('--fuzz', String(Math.max(1, trials)));
    }
    if (request.include && targets.length > 0) {
      for (const t of targets) {
        args.push('--exact', '-k', t.id);
      }
    }

    const res = await runBlood(binary, args, root);
    const byName = new Map<string, BloodTestChoice>();
    let globalReplay = '';
    if (res.stdout.trim()) {
      try {
        const parsed = JSON.parse(res.stdout) as BloodTestJson;
        globalReplay = parsed.replay ?? '';
        for (const c of parsed.choices ?? []) {
          byName.set(c.name, c);
        }
      } catch (err) {
        this.outputChannel.appendLine(
          `[blood-test] failed to parse test JSON: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    for (const item of targets) {
      const choice = byName.get(item.id);
      if (!choice) {
        if (res.exitCode === 0) run.passed(item);
        else run.failed(item, new vscode.TestMessage(res.stderr || res.stdout || 'Test did not execute'));
        continue;
      }

      if (choice.refusal) {
        run.skipped(item);
        continue;
      }

      const stop = choice.observation?.stop ?? '';
      if (stop === 'Complete' || stop === 'Passed' || (res.exitCode === 0 && !choice.observation?.detail)) {
        run.passed(item);
      } else {
        const replay = choice.replay || choice.observation?.rerun || globalReplay;
        if (replay) {
          this.lastReplayToken = replay;
        }
        const detail = [
          choice.observation?.detail,
          choice.observation?.seed !== undefined && choice.observation?.seed !== null
            ? `Seed: ${choice.observation.seed}`
            : '',
          replay ? `Replay token: ${replay} (run "Blood: Replay Failing Test Token")` : '',
          choice.observation?.stderr,
          choice.observation?.stdout,
        ]
          .filter(Boolean)
          .join('\n') || `Test failed (stop: ${stop || 'unknown'})`;
        run.failed(item, new vscode.TestMessage(detail));
        if (replay) {
          void vscode.window
            .showWarningMessage(`Fuzz/test failure in ${item.id}. Replay token captured.`, 'Replay Now')
            .then((sel) => {
              if (sel === 'Replay Now') void this.replayToken(replay);
            });
        }
      }
    }

    run.end();
  }

  public dispose(): void {
    this.controller.dispose();
  }
}
