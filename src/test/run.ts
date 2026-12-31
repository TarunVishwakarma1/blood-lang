import {
  buildAiRulesMarkdown,
  buildCursorRulesMdc,
  buildDiagnosticFixPrompt,
  buildProjectSummaryMarkdown,
} from '../ai/contextBuilder.js';
import { buildMissingMatchArms, buildMissingStructFields } from '../codeActions/autofill.js';
import { findAlwaysFailingFunctions, findUnreachableRanges } from '../diagnostics/unreachable.js';
import { formatBlood } from '../formatter/core.js';
import { scanBloodSource } from '../index/localScanner.js';
import { parseShowMembers } from '../index/showParser.js';
import {
  findIdentifierOccurrences,
  findScopedOccurrences,
  resolveScopeTarget,
} from '../index/tokenSearch.js';

function assert(cond: unknown, msg: string): void {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

function assertEq<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`FAIL [${label}]\nExpected:\n${String(expected)}\nActual:\n${String(actual)}`);
  }
}

let passed = 0;
const test = (name: string, fn: () => void) => {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
};

test('formatter normalizes spacing, needs/fails, unary minus, raw strings, and idempotency', () => {
  const input = [
    'pub fn f(x:i64)->i64 needs{std.sys.Stdio} fails{std.sys.IoError}{',
    'let a=-1',
    'let b=a-1',
    'let c=g(-1,-2)',
    'let d = r#"keep   spaces"#',
    'let e = .Some(x)',
    'let m = match e { .Some(v)=>v, .None=>0 }',
    '',
    '',
    '}',
  ].join('\n');
  const out = formatBlood(input, { tabSize: 4, insertSpaces: true, printWidth: 100 });
  const expected = [
    'pub fn f(x: i64) -> i64 needs { std.sys.Stdio } fails { std.sys.IoError } {',
    '    let a = -1',
    '    let b = a - 1',
    '    let c = g(-1, -2)',
    '    let d = r#"keep   spaces"#',
    '    let e = .Some(x)',
    '    let m = match e { .Some(v) => v, .None => 0 }',
    '}',
    '',
  ].join('\n');
  assertEq(out, expected, 'formatted output');
  assertEq(formatBlood(out, { tabSize: 4, insertSpaces: true, printWidth: 100 }), out, 'idempotent');
});

test('formatter wraps long parameter lists over printWidth', () => {
  const long = 'pub fn compute(first_arg: u64, second_arg: str, third_arg: Vec<u8>) -> bool { true }';
  const out = formatBlood(long, { tabSize: 4, insertSpaces: true, printWidth: 60 });
  assert(out.includes('\n    first_arg: u64,\n'), `expected wrapped param list:\n${out}`);
});

test('formatter wraps long struct literals over printWidth', () => {
  const long = 'let user = User { id: 1, name: "alice", email: "alice@example.com", active: true }';
  const out = formatBlood(long, { tabSize: 4, insertSpaces: true, printWidth: 50 });
  assert(out.includes('\n    id: 1,\n'), `expected wrapped struct literal:\n${out}`);
  assert(out.includes('\n    email: "alice@example.com",\n'), `expected wrapped field:\n${out}`);
});

test('formatter wraps long chained method calls over printWidth', () => {
  const long = 'let x = items.filter().map().collect().trim()';
  const out = formatBlood(long, { tabSize: 4, insertSpaces: true, printWidth: 30 });
  assert(out.includes('\n    .map()\n'), `expected wrapped chain:\n${out}`);
});

test('showParser extracts service ops while ignoring doc comment mentions', () => {
  const text = [
    'namespace std;',
    '/// Fake extern service example { fn fake() { } }',
    'pub shareable service std.sys.Clock default std.sys.Clock.Live {',
    '    /// Monotonic time.',
    '    fn now() -> u64;',
    '    priv fn hidden() -> u64 { 0 }',
    '    fn zone_offset(t: std.time.Timestamp) -> i64 fails { std.sys.IoError };',
    '}',
  ].join('\n');
  const ops = parseShowMembers('std.sys.Clock', 'service', text);
  assertEq(ops.length, 2, 'clock op count');
  assertEq(ops[0].label, 'now', 'first op');
  assertEq(ops[0].needs, 'std.sys.Clock', 'inferred service need');
  assertEq(ops[1].fails, 'std.sys.IoError', 'fails clause preserved');
});

test('showParser extracts enum variants and struct fields', () => {
  const enumSrc = 'pub enum IoKind {\n    NotFound,\n    Other { code: i32 },\n    Code(i32),\n}';
  const variants = parseShowMembers('std.sys.IoKind', 'enum', enumSrc);
  assertEq(variants.length, 3, 'variant count');
  assertEq(variants[1].snippet, 'Other { code: ${1:code} }', 'struct variant snippet');
  assertEq(variants[2].snippet, 'Code(${1:i32})', 'tuple variant snippet');

  const structSrc = 'pub struct IoError {\n    kind: IoKind,\n    path: str,\n}';
  const fields = parseShowMembers('std.sys.IoError', 'struct', structSrc);
  assertEq(fields.map((f) => f.label).join(','), 'kind,path', 'struct fields');
});

test('showParser handles Windows CRLF line endings cleanly', () => {
  const crlf = 'pub service Demo {\r\n    fn ping() -> bool;\r\n}\r\n';
  const ops = parseShowMembers('Demo', 'service', crlf);
  assertEq(ops.length, 1, 'crlf op count');
  assertEq(ops[0].label, 'ping', 'crlf op label');
});

test('localScanner extracts namespace, fn, needs/fails, returnType, and snippets', () => {
  const src = [
    'namespace greeting',
    '/// Greets the caller.',
    'pub fn greet(name: str) -> str needs { std.sys.Stdio } fails { std.sys.IoError } {',
    '    name',
    '}',
    'pub fn farewell() needs { std.sys.Stdio } fails { std.sys.IoError } {',
    '    fail std.sys.IoError { kind: .NotFound, path: "greeting" }',
    '}',
  ].join('\n');
  const syms = scanBloodSource(src, 'greeting.blood');
  assertEq(syms.length, 2, 'symbol count');
  assertEq(syms[0].name, 'greeting.greet', 'qualified name');
  assertEq(syms[0].needs, 'std.sys.Stdio', 'needs');
  assertEq(syms[0].fails, 'std.sys.IoError', 'fails');
  assertEq(syms[0].snippet, 'greet(${1:name})', 'fn snippet');
});

test('findIdentifierOccurrences skips comments, strings, raw strings, and partial matches', () => {
  const src = [
    'let greet = greet()',
    '// greet in comment',
    'let s = "greet inside string"',
    'let r = r#"greet inside raw"#',
    'let greeting = 1',
    'greeting.greet()',
  ].join('\n');
  const occs = findIdentifierOccurrences(src, 'greet');
  assertEq(occs.length, 3, 'exact occurrence count');
});

test('scope-aware rename/references separates local vars from namespace.fn symbols', () => {
  const mainSrc = [
    'namespace hello',
    'pub fn greet() -> str { "hi" }',
    'pub fn main() {',
    '    let greet = greet()',
    '    greeting.greet()',
    '    let _ = greet',
    '}',
  ].join('\n');
  const greetingSrc = [
    'namespace greeting',
    'pub fn greet() -> str { "yo" }',
  ].join('\n');

  // Cursor on `let greet` (local binding) -> only local `greet` occurrences inside `main()`
  const localTarget = resolveScopeTarget(mainSrc, 3, 8, 13);
  assertEq(localTarget.kind, 'local', 'detected local binding');
  const localInMain = findScopedOccurrences(mainSrc, localTarget, true);
  assertEq(localInMain.length, 3, 'local matches inside main (excluding greeting.greet)');
  const localInOther = findScopedOccurrences(greetingSrc, localTarget, false);
  assertEq(localInOther.length, 0, 'local does not leak to other file');

  // Cursor on `greeting.greet()` -> matches `greeting.greet` in main and decl in greeting, NOT `hello.greet`
  const qTarget = resolveScopeTarget(mainSrc, 4, 13, 18);
  assertEq(qTarget.kind, 'symbol', 'detected symbol');
  assertEq(qTarget.qualifiedName, 'greeting.greet', 'qualified target');
  const qInMain = findScopedOccurrences(mainSrc, qTarget, true);
  assertEq(qInMain.map((o) => o.line).join(','), '4', 'only greeting.greet in main');
  const qInGreeting = findScopedOccurrences(greetingSrc, qTarget, false);
  assertEq(qInGreeting.map((o) => o.line).join(','), '1', 'decl in greeting');
});

test('unreachable analyzer flags code after fail, return, and always-failing calls', () => {
  const libSrc = [
    'namespace greeting',
    'pub fn farewell() fails { std.sys.IoError } {',
    '    fail std.sys.IoError { kind: .NotFound, path: "g" }',
    '}',
  ].join('\n');
  const alwaysFailing = new Set(findAlwaysFailingFunctions(libSrc));
  assert(alwaysFailing.has('greeting.farewell'), 'detected always-failing greeting.farewell');

  const mainSrc = [
    'namespace hello',
    'pub fn direct() fails { std.sys.IoError } {',
    '    fail std.sys.IoError { kind: .NotFound, path: "x" }',
    '    let dead: u64 = 1',
    '    let _ = dead',
    '}',
    'pub fn caller() fails { std.sys.IoError } {',
    '    greeting.farewell()?',
    '    let also_dead: u64 = 2',
    '    let _ = also_dead',
    '}',
    'pub fn guarded(flag: bool) fails { std.sys.IoError } {',
    '    if flag {',
    '        fail std.sys.IoError { kind: .NotFound, path: "y" }',
    '    }',
    '    let alive: u64 = 3',
    '    let _ = alive',
    '}',
  ].join('\n');
  const findings = findUnreachableRanges(mainSrc, alwaysFailing);
  assertEq(findings.length, 2, 'two unreachable spans (direct + caller, not guarded)');
  assertEq(`${findings[0].startLine}-${findings[0].endLine}`, '3-4', 'direct dead lines');
  assertEq(`${findings[1].startLine}-${findings[1].endLine}`, '8-9', 'caller dead lines');
});

test('autofill generates exhaustive match arms and missing struct fields', () => {
  const arms = buildMissingMatchArms(
    [
      { label: 'NotFound', params: [], sig: 'IoKind.NotFound' },
      { label: 'Other', params: ['code: i32'], sig: 'IoKind.Other { code: i32 }' },
      { label: 'Code', params: ['i32'], sig: 'IoKind.Code(i32)' },
    ],
    'match k { .NotFound => {}, }',
    '    ',
  );
  assertEq(arms.length, 2, 'skips already-present NotFound');
  assertEq(arms[0], '    .Other { code } => {},', 'struct variant arm');
  assertEq(arms[1], '    .Code(v0) => {},', 'tuple variant arm');

  const fields = buildMissingStructFields(['kind', 'path', 'code'], ' kind: .NotFound ');
  assertEq(fields.join(', '), 'path: _, code: _', 'missing struct fields');
});

test('AI context builder creates accurate rules, Cursor MDC, fix prompts, and summaries', () => {
  const md = buildAiRulesMarkdown({
    packageName: 'hello',
    entry: 'hello.main',
    symbols: [{ name: 'greeting.greet', sig: 'pub fn greet() -> str', kind: 'fn' }],
    compilerVersion: 'blood 0.0.28',
  });
  assert(md.includes('Dot paths only'), 'includes dot path rule');
  assert(md.includes('never write `let mut`'), 'includes let mut rule');
  assert(md.includes('pub fn greet() -> str'), 'includes workspace symbols');

  const mdc = buildCursorRulesMdc(md);
  assert(mdc.startsWith('---\n'), 'Cursor MDC frontmatter');

  const fix = buildDiagnosticFixPrompt({
    code: 'unhandled_failure',
    message: 'raises IoError',
    file: 'main.blood',
    line: 5,
    enclosingFn: 'pub fn main() { greet() }',
    guideTopic: 'effects',
    guideExcerpt: 'Use `?` to propagate.',
  });
  assert(fix.includes('unhandled_failure'), 'includes error code');
  assert(fix.includes('blood guide effects'), 'includes guide label');

  const summary = buildProjectSummaryMarkdown({
    packageName: 'hello',
    symbols: [{ name: 'hello.main', sig: 'pub fn main()' }],
    diagnostics: [{ file: 'main.blood', line: 5, severity: 'error', code: 'unhandled_failure', message: 'boom' }],
  });
  assert(summary.includes('unhandled_failure'), 'includes diagnostic in summary');
});

console.log(`\n${passed} unit test(s) passed.`);
