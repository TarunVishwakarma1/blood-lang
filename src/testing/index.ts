import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { findBloodRoot, resolveBloodBinary, runBlood } from '../bloodCli.js';

interface BloodTestChoice {
  name: string;
  path?: string;
  refusal?: string;
  cached?: boolean;
  observation?: {
    stop?: string;
    detail?: string;
    stdout?: string;
    stderr?: string;
  } | null;
}

interface BloodTestJson {
  ok?: boolean;
  passed?: number;
  failed?: number;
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
      (request, token) => this.runTests(request, token),
      true,
    );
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

    for (const t of targets) {
      run.started(t);
    }

    if (token.isCancellationRequested) {
      run.end();
      return;
    }

    const args = ['test', '--json'];
    if (request.include && targets.length > 0) {
      for (const t of targets) {
        args.push('--exact', '-k', t.id);
      }
    }

    const res = await runBlood(binary, args, root);
    const byName = new Map<string, BloodTestChoice>();
    if (res.stdout.trim()) {
      try {
        const parsed = JSON.parse(res.stdout) as BloodTestJson;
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
        const detail = [
          choice.observation?.detail,
          choice.observation?.stderr,
          choice.observation?.stdout,
        ]
          .filter(Boolean)
          .join('\n') || `Test failed (stop: ${stop || 'unknown'})`;
        run.failed(item, new vscode.TestMessage(detail));
      }
    }

    run.end();
  }

  public dispose(): void {
    this.controller.dispose();
  }
}
