import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import * as vscode from 'vscode';

/**
 * Resolves the `blood` CLI binary in order:
 * 1. `blood.executablePath` setting
 * 2. `blood` on `PATH`
 * 3. `~/.blood/bin/blood`
 */
export function resolveBloodBinary(): string | undefined {
  const configured = vscode.workspace
    .getConfiguration('blood')
    .get<string>('executablePath', '')
    .trim();

  if (configured.length > 0) {
    return configured;
  }

  const pathEnv = process.env.PATH ?? '';
  const exeName = process.platform === 'win32' ? 'blood.exe' : 'blood';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) {
      continue;
    }
    const candidate = path.join(dir, exeName);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  const defaultInstall = path.join(os.homedir(), '.blood', 'bin', exeName);
  if (fs.existsSync(defaultInstall)) {
    return defaultInstall;
  }

  return undefined;
}

/**
 * Finds the nearest directory containing `package.blood` or `workspace.blood`.
 */
export function findBloodRoot(startPath: string): string | undefined {
  let current = fs.existsSync(startPath) && fs.statSync(startPath).isDirectory()
    ? startPath
    : path.dirname(startPath);

  while (true) {
    if (
      fs.existsSync(path.join(current, 'package.blood')) ||
      fs.existsSync(path.join(current, 'workspace.blood'))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

export interface BloodCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Normalizes a filesystem path for cross-platform comparison (handles Windows drive-letter casing).
 */
export function normalizeFsPath(p: string): string {
  const normalized = path.normalize(p);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

export function pathsEqual(a: string, b: string): boolean {
  return normalizeFsPath(a) === normalizeFsPath(b);
}

export function isPathInside(child: string, root: string): boolean {
  const rel = path.relative(normalizeFsPath(root), normalizeFsPath(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function runBlood(
  binary: string,
  args: string[],
  cwd: string,
  signal?: AbortSignal,
): Promise<BloodCommandResult> {
  return new Promise((resolve) => {
    execFile(
      binary,
      args,
      { cwd, maxBuffer: 25 * 1024 * 1024, signal },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout, stderr });
          return;
        }
        const code = typeof err.code === 'number' ? err.code : 1;
        resolve({ exitCode: code, stdout, stderr });
      },
    );
  });
}
