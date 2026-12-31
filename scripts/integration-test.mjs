import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as esbuild from 'esbuild';

function findBlood() {
  const candidates = [
    process.env.BLOOD_BIN,
    path.join(os.homedir(), '.blood', 'bin', process.platform === 'win32' ? 'blood.exe' : 'blood'),
  ].filter(Boolean);
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return undefined;
}

const bloodBin = findBlood();
if (!bloodBin) {
  console.log('SKIP integration test: blood CLI not found in PATH or ~/.blood/bin/blood');
  process.exit(0);
}

const loadTs = (entry) => {
  const built = esbuild.buildSync({ entryPoints: [entry], bundle: true, format: 'cjs', write: false, platform: 'node' });
  const mod = { exports: {} };
  new Function('module', 'exports', built.outputFiles[0].text)(mod, mod.exports);
  return mod.exports;
};

const { scanBloodSource } = loadTs('src/index/localScanner.ts');
const { parseShowMembers } = loadTs('src/index/showParser.ts');
const { findScopedOccurrences, resolveScopeTarget } = loadTs('src/index/tokenSearch.ts');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'blood-toolkit-it-'));
try {
  fs.writeFileSync(path.join(tmpDir, 'package.blood'), 'Package {\n    name: "it"\n    version: "0.1.0"\n    entry: "it.main"\n}\n');
  const helperSrc = 'namespace helper\n\npub fn greet() needs { std.sys.Stdio } fails { std.sys.IoError } {\n    std.sys.Stdio.write_out("hi\\n")?\n}\n';
  const mainSrc = 'namespace it\n\npub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {\n    helper.greet()?\n}\n\ntest "smoke" {\n    assert true\n}\n';
  fs.writeFileSync(path.join(tmpDir, 'helper.blood'), helperSrc);
  fs.writeFileSync(path.join(tmpDir, 'main.blood'), mainSrc);

  // 1. Check
  const check = JSON.parse(execFileSync(bloodBin, ['check', '--json', '--all-errors'], { cwd: tmpDir, encoding: 'utf8' }));
  if (!check.ok) throw new Error(`blood check failed: ${JSON.stringify(check.diagnostics)}`);
  console.log('  ok  blood check --json --all-errors');

  // 2. Test list
  const tests = JSON.parse(execFileSync(bloodBin, ['test', '--list', '--json'], { cwd: tmpDir, encoding: 'utf8' }));
  if ((tests.choices?.length ?? 0) !== 1) throw new Error('expected 1 test in --list');
  console.log('  ok  blood test --list --json');

  // 3. Stdio service expansion
  const stdio = JSON.parse(execFileSync(bloodBin, ['show', '--json', 'std.sys.Stdio'], { cwd: tmpDir, encoding: 'utf8' }));
  const ops = parseShowMembers('std.sys.Stdio', 'service', stdio.text);
  if (!ops.some((o) => o.label === 'write_out')) throw new Error('missing write_out op');
  console.log(`  ok  std.sys.Stdio expanded (${ops.length} ops, includes write_out)`);

  // 4. Local scanner & scope-aware references
  const syms = scanBloodSource(helperSrc, 'helper.blood');
  if (syms[0]?.name !== 'helper.greet') throw new Error('expected helper.greet');
  const target = resolveScopeTarget(mainSrc, 3, 11, 16);
  const refs = findScopedOccurrences(helperSrc, target, false);
  if (refs.length !== 1) throw new Error(`expected 1 ref in helper.blood, got ${refs.length}`);
  console.log('  ok  localScanner + scoped cross-file references');

  // 5. Guide JSON
  const guide = JSON.parse(execFileSync(bloodBin, ['guide', 'effects', '--json'], { cwd: tmpDir, encoding: 'utf8' }));
  if (!guide.text || guide.text.length < 100) throw new Error('unexpected guide output');
  console.log('  ok  blood guide effects --json');

  console.log('\n5 integration check(s) passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
