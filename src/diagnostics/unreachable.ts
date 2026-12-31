export interface UnreachableFinding {
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
  causeLine: number;
  reason: string;
  message: string;
}

interface BlockFrame {
  kind: 'fn' | 'block' | 'try' | 'catch' | 'other';
  terminated?: { line: number; reason: string };
  /** Tracks a pending unreachable span so consecutive dead lines merge into one diagnostic. */
  deadStartLine?: number;
  deadStartCol?: number;
  deadEndLine?: number;
  deadEndCol?: number;
  /** True right after an `if` / `else` / `match` / `try` header brace. */
  fnName?: string;
}

function stripStringsAndComments(line: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '/' && line[i + 1] === '/') break;
    if (ch === '"') {
      inStr = true;
      out += '""';
      continue;
    }
    out += ch;
  }
  return out;
}

function isUnconditionalDiverge(
  trimmed: string,
  alwaysFailingFns: Set<string>,
): string | undefined {
  if (/^fail\b/.test(trimmed)) return '`fail`';
  if (/^return\b/.test(trimmed)) return '`return`';
  if (/^break\b/.test(trimmed)) return '`break`';
  if (/^continue(?:\s*\(|$)/.test(trimmed)) return '`continue`';

  // Propagated call to a function known to unconditionally fail (`boom()?` or `greeting.farewell()?`)
  const callQ = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)\s*\([^)]*\)\s*\?$/);
  if (callQ) {
    const callee = callQ[1];
    if (alwaysFailingFns.has(callee)) {
      return `\`${callee}()?\` (which always fails)`;
    }
    const short = callee.split('.').pop();
    if (short && alwaysFailingFns.has(short)) {
      return `\`${callee}()?\` (which always fails)`;
    }
  }

  return undefined;
}

/**
 * Finds functions in `source` whose body unconditionally executes `fail ...`
 * at the function's own top-level block (not guarded by `if`, `match`, or `try`).
 */
export function findAlwaysFailingFunctions(source: string): string[] {
  const lines = source.split(/\r?\n/);
  const result: string[] = [];
  let ns = '';
  let depth = 0;
  let currentFn: string | undefined;
  let fnBodyStarted = false;
  let fnFailedAtTop = false;
  let inRawEnd: string | undefined;

  for (const raw of lines) {
    if (inRawEnd !== undefined) {
      if (raw.includes(inRawEnd)) inRawEnd = undefined;
      continue;
    }
    const clean = stripStringsAndComments(raw);
    const trimmed = clean.trim();
    if (!trimmed) continue;

    if (depth === 0 && !currentFn) {
      const nsM = trimmed.match(/^namespace\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
      if (nsM) ns = nsM[1];
      const fnM = trimmed.match(/^(?:pub\s+|priv\s+)?fn\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*(?:<[^>]*>)?\s*\(/);
      if (fnM) {
        currentFn = fnM[1];
        fnBodyStarted = false;
        fnFailedAtTop = false;
      }
    } else if (depth === 1 && fnBodyStarted && currentFn && /^fail\b/.test(trimmed)) {
      fnFailedAtTop = true;
    }

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (ch === '{') {
        if (depth === 0 && currentFn && !fnBodyStarted) {
          const before = clean.slice(0, i).trimEnd();
          if (!/\b(?:needs|fails)$/.test(before)) {
            fnBodyStarted = true;
          }
        }
        depth++;
      } else if (ch === '}') {
        depth = Math.max(0, depth - 1);
        if (depth === 0 && currentFn && fnBodyStarted) {
          if (fnFailedAtTop) {
            result.push(currentFn);
            if (ns && !currentFn.startsWith(`${ns}.`)) {
              result.push(`${ns}.${currentFn}`);
            }
          }
          currentFn = undefined;
          fnBodyStarted = false;
          fnFailedAtTop = false;
        }
      }
    }
  }

  return result;
}

/**
 * Finds unreachable statements following an unconditional `fail`, `return`, `break`,
 * `continue`, or propagated call to an always-failing function (`foo()?`).
 *
 * Also respects `try { ... } catch { ... }` — a `fail` inside `try` is caught rather
 * than making code after `try { ... } catch { ... }` unreachable.
 */
export function findUnreachableRanges(
  source: string,
  alwaysFailingFns: Set<string> = new Set(),
): UnreachableFinding[] {
  const lines = source.split(/\r?\n/);
  const findings: UnreachableFinding[] = [];
  const stack: BlockFrame[] = [];
  let inRawEnd: string | undefined;

  const flushDead = (frame: BlockFrame) => {
    if (
      frame.terminated &&
      frame.deadStartLine !== undefined &&
      frame.deadStartCol !== undefined &&
      frame.deadEndLine !== undefined &&
      frame.deadEndCol !== undefined
    ) {
      findings.push({
        startLine: frame.deadStartLine,
        startCol: frame.deadStartCol,
        endLine: frame.deadEndLine,
        endCol: frame.deadEndCol,
        causeLine: frame.terminated.line,
        reason: frame.terminated.reason,
        message: `Unreachable code after ${frame.terminated.reason} on line ${frame.terminated.line + 1} — this code will never run.`,
      });
    }
    frame.deadStartLine = undefined;
    frame.deadStartCol = undefined;
    frame.deadEndLine = undefined;
    frame.deadEndCol = undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (inRawEnd !== undefined) {
      if (raw.includes(inRawEnd)) inRawEnd = undefined;
      continue;
    }

    const rawStart = raw.match(/\br(#+)"/);
    if (rawStart) {
      const marker = `"${rawStart[1]}`;
      if (!raw.slice(raw.indexOf(rawStart[0]) + rawStart[0].length).includes(marker)) {
        inRawEnd = marker;
      }
    }

    const clean = stripStringsAndComments(raw);
    const trimmed = clean.trim();
    if (!trimmed) continue;

    // Count leading closing braces for popping frames before inspecting the rest of the line
    let leadingCloses = 0;
    for (const ch of trimmed) {
      if (ch === '}') leadingCloses++;
      else break;
    }
    for (let c = 0; c < leadingCloses; c++) {
      const popped = stack.pop();
      if (popped) flushDead(popped);
    }

    const afterCloses = trimmed.slice(leadingCloses).trim();
    const top = stack[stack.length - 1];

    // If the current frame already terminated (and we're inside a `fn`/`try`/`catch`/`block`),
    // mark this statement line unreachable.
    if (
      top &&
      top.terminated &&
      afterCloses.length > 0 &&
      !afterCloses.startsWith('catch') &&
      !afterCloses.startsWith('else')
    ) {
      const firstCol = raw.search(/\S/);
      if (top.deadStartLine === undefined) {
        top.deadStartLine = i;
        top.deadStartCol = Math.max(0, firstCol);
      }
      top.deadEndLine = i;
      top.deadEndCol = raw.length;
    } else if (top && !top.terminated && afterCloses.length > 0 && top.kind !== 'other') {
      // Check if this statement unconditionally diverges at this frame's level
      const reason = isUnconditionalDiverge(afterCloses, alwaysFailingFns);
      if (reason && (top.kind === 'fn' || top.kind === 'block' || top.kind === 'try' || top.kind === 'catch')) {
        // Defer termination if the statement opens a multi-line `{` block (e.g. `fail Err {\n ...\n}`)
        const opens = (afterCloses.match(/\{/g)?.length ?? 0) - (afterCloses.match(/\}/g)?.length ?? 0);
        if (opens <= 0) {
          top.terminated = { line: i, reason };
        }
      }
    }

    // Track braces opened on the remainder of the line (after leading `}` already popped)
    const restOpens = afterCloses.match(/\{/g)?.length ?? 0;
    const restCloses = afterCloses.match(/\}/g)?.length ?? 0;
    const net = restOpens - restCloses;
    if (net > 0) {
      for (let o = 0; o < net; o++) {
        let kind: BlockFrame['kind'] = 'block';
        if (o === 0) {
          if (/^(?:pub\s+|priv\s+)?fn\s+/.test(afterCloses) || /^test\s+"/.test(afterCloses)) kind = 'fn';
          else if (/^try\b/.test(afterCloses)) kind = 'try';
          else if (/^catch\b/.test(afterCloses)) kind = 'catch';
          else if (/^(?:pub\s+|priv\s+)?(?:struct|enum|trait|service|impl)\b/.test(afterCloses)) kind = 'other';
          else if (/^fail\b/.test(afterCloses)) {
            // Multi-line `fail Foo { ... }` marks the enclosing frame terminated once closed
            if (top && !top.terminated) {
              top.terminated = { line: i, reason: '`fail`' };
            }
            kind = 'other';
          }
        }
        stack.push({ kind });
      }
    } else if (net < 0) {
      for (let c = 0; c < -net; c++) {
        const popped = stack.pop();
        if (popped) flushDead(popped);
      }
    }
  }

  while (stack.length > 0) {
    const popped = stack.pop();
    if (popped) flushDead(popped);
  }

  return findings;
}
