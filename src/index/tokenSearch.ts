export interface TokenOccurrence {
  line: number;
  startCol: number;
  endCol: number;
}

export interface ScopeTarget {
  kind: 'local' | 'symbol';
  shortName: string;
  /** Full qualified name when `kind === 'symbol'`, e.g. `greeting.greet`. */
  qualifiedName?: string;
  /** Namespace owning the symbol when `kind === 'symbol'`, e.g. `greeting`. */
  namespace?: string;
  /** Line bounds (inclusive) for `kind === 'local'` inside the active file. */
  localStartLine?: number;
  localEndLine?: number;
}

function isIdentPart(ch: string): boolean {
  return (
    (ch >= 'a' && ch <= 'z') ||
    (ch >= 'A' && ch <= 'Z') ||
    (ch >= '0' && ch <= '9') ||
    ch === '_'
  );
}

/**
 * Finds exact identifier occurrences outside `//` line comments and strings.
 */
export function findIdentifierOccurrences(source: string, target: string): TokenOccurrence[] {
  if (!target) return [];
  const results: TokenOccurrence[] = [];
  const lines = source.split(/\r?\n/);
  let inRawEnd: string | undefined;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    if (inRawEnd !== undefined) {
      if (line.includes(inRawEnd)) inRawEnd = undefined;
      continue;
    }

    let inStr = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      const next = line[i + 1];

      if (inStr) {
        if (ch === '\\') { i++; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === 'r' && next === '#') {
        let h = i + 1;
        while (h < line.length && line[h] === '#') h++;
        if (line[h] === '"') {
          const marker = `"${'#'.repeat(h - (i + 1))}`;
          const close = line.indexOf(marker, h + 1);
          if (close === -1) { inRawEnd = marker; break; }
          i = close + marker.length - 1;
          continue;
        }
      }
      if (ch === '"') { inStr = true; continue; }

      if (line.startsWith(target, i)) {
        const beforeOk = i === 0 || !isIdentPart(line[i - 1]);
        const afterIdx = i + target.length;
        const afterOk = afterIdx >= line.length || !isIdentPart(line[afterIdx]);
        if (beforeOk && afterOk) {
          results.push({ line: lineIdx, startCol: i, endCol: afterIdx });
          i = afterIdx - 1;
        }
      }
    }
  }

  return results;
}

/**
 * Finds the enclosing `fn` or `test` line span (`[startLine, endLine]`) around `cursorLine`.
 */
export function findEnclosingBlock(source: string, cursorLine: number): { startLine: number; endLine: number } {
  const lines = source.split(/\r?\n/);
  let startLine = 0;
  for (let i = Math.min(cursorLine, lines.length - 1); i >= 0; i--) {
    if (/^\s*(?:pub\s+|priv\s+)?fn\s+|^\s*test\s+"/.test(lines[i])) {
      startLine = i;
      break;
    }
  }

  let depth = 0;
  let opened = false;
  let endLine = lines.length - 1;
  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i];
    let inStr = false;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (inStr) {
        if (ch === '\\') { c++; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '/' && line[c + 1] === '/') break;
      if (ch === '"') { inStr = true; continue; }
      if (ch === '{') { depth++; opened = true; }
      else if (ch === '}') {
        depth--;
        if (opened && depth === 0) {
          endLine = i;
          return { startLine, endLine };
        }
      }
    }
  }
  return { startLine, endLine };
}

/**
 * Determines whether the token at `(line, col)` in `source` refers to a local binding
 * (`let`, `for`, `fn` parameter) or a namespace-qualified symbol (`ns.name`).
 */
export function resolveScopeTarget(
  source: string,
  lineIdx: number,
  startCol: number,
  endCol: number,
): ScopeTarget {
  const lines = source.split(/\r?\n/);
  const line = lines[lineIdx] ?? '';
  const shortName = line.slice(startCol, endCol);

  // Check if preceded by a namespace qualifier like `greeting.`
  const before = line.slice(0, startCol);
  const dotPrefixMatch = before.match(/([a-zA-Z_][a-zA-Z0-9_.]*)\.$/);
  if (dotPrefixMatch) {
    const ns = dotPrefixMatch[1];
    return {
      kind: 'symbol',
      shortName,
      namespace: ns,
      qualifiedName: `${ns}.${shortName}`,
    };
  }

  // Detect active namespace at cursorLine
  let fileNs = '';
  for (let i = 0; i <= Math.min(lineIdx, lines.length - 1); i++) {
    const nsM = lines[i].match(/^\s*namespace\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
    if (nsM) fileNs = nsM[1];
  }

  // If on a top-level `fn <name>` declaration, it's a symbol in `fileNs`
  if (new RegExp(`^\\s*(?:pub\\s+|priv\\s+)?fn\\s+${shortName}\\b`).test(line)) {
    return {
      kind: 'symbol',
      shortName,
      namespace: fileNs,
      qualifiedName: fileNs ? `${fileNs}.${shortName}` : shortName,
    };
  }

  // Check if declared as a local variable/param inside the enclosing block
  const block = findEnclosingBlock(source, lineIdx);
  for (let i = block.startLine; i <= Math.min(lineIdx, block.endLine); i++) {
    const l = lines[i];
    if (
      new RegExp(`\\blet\\s+${shortName}\\b`).test(l) ||
      new RegExp(`\\bfor\\s+(?:mut\\s+|move\\s+)?${shortName}\\s+in\\b`).test(l) ||
      (i === block.startLine && new RegExp(`[(,]\\s*(?:mut\\s+|move\\s+)?${shortName}\\s*:`).test(l))
    ) {
      return {
        kind: 'local',
        shortName,
        localStartLine: block.startLine,
        localEndLine: block.endLine,
      };
    }
  }

  // Default: treat as symbol in the current namespace
  return {
    kind: 'symbol',
    shortName,
    namespace: fileNs,
    qualifiedName: fileNs ? `${fileNs}.${shortName}` : shortName,
  };
}

/**
 * Scope-aware occurrence search:
 * - For `local`: only matches inside `[localStartLine, localEndLine]` and skips `other.<name>` member accesses.
 * - For `symbol`: matches `<namespace>.<shortName>` everywhere, and bare `<shortName>` ONLY inside `<namespace>`
 *   when not shadowed by a local `let`/`param` or preceded by a different namespace dot.
 */
export function findScopedOccurrences(
  source: string,
  target: ScopeTarget,
  isSameFile: boolean,
): TokenOccurrence[] {
  const lines = source.split(/\r?\n/);

  if (target.kind === 'local') {
    if (!isSameFile) return [];
    const start = target.localStartLine ?? 0;
    const end = target.localEndLine ?? lines.length - 1;
    const results: TokenOccurrence[] = [];
    for (const occ of findIdentifierOccurrences(source, target.shortName)) {
      if (occ.line < start || occ.line > end) continue;
      const before = lines[occ.line].slice(0, occ.startCol);
      if (before.endsWith('.')) continue; // skip `greeting.greet` when renaming local `greet`
      results.push(occ);
    }
    return results;
  }

  const results: TokenOccurrence[] = [];
  // Track namespace per line
  const nsByLine: string[] = [];
  let curNs = '';
  for (const l of lines) {
    const nsM = l.match(/^\s*namespace\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
    if (nsM) curNs = nsM[1];
    nsByLine.push(curNs);
  }

  // Cache local-shadow detection per enclosing block
  const shadowCache = new Map<number, boolean>();
  const isShadowedByLocal = (lineIdx: number): boolean => {
    const block = findEnclosingBlock(source, lineIdx);
    const cached = shadowCache.get(block.startLine);
    if (cached !== undefined) return cached;
    let shadowed = false;
    for (let i = block.startLine; i <= block.endLine; i++) {
      const l = lines[i];
      if (
        new RegExp(`\\blet\\s+${target.shortName}\\b`).test(l) ||
        new RegExp(`\\bfor\\s+(?:mut\\s+|move\\s+)?${target.shortName}\\s+in\\b`).test(l) ||
        (i === block.startLine && new RegExp(`[(,]\\s*(?:mut\\s+|move\\s+)?${target.shortName}\\s*:`).test(l))
      ) {
        shadowed = true;
        break;
      }
    }
    shadowCache.set(block.startLine, shadowed);
    return shadowed;
  };

  for (const occ of findIdentifierOccurrences(source, target.shortName)) {
    const line = lines[occ.line];
    const before = line.slice(0, occ.startCol);
    const dotMatch = before.match(/([a-zA-Z_][a-zA-Z0-9_.]*)\.$/);

    if (dotMatch) {
      // Qualified access: only match if qualifier matches target.namespace!
      if (target.namespace && dotMatch[1] === target.namespace) {
        results.push(occ);
      }
      continue;
    }

    // Bare name: only match inside the owning namespace and not shadowed by a local `let`
    // (Wait: allow the declaration line itself `fn greet()` and `let x = greet()` RHS)
    const isSameNs = !target.namespace || nsByLine[occ.line] === target.namespace;
    if (!isSameNs) continue;

    const isDecl = new RegExp(`^\\s*(?:pub\\s+|priv\\s+)?fn\\s+${target.shortName}\\b`).test(line);
    const isLetBinding = new RegExp(`\\blet\\s+${target.shortName}\\b`).test(line.slice(0, occ.endCol)) &&
      line.slice(occ.endCol).trimStart().startsWith('=');
    if (isLetBinding) continue;

    const isCall = line.slice(occ.endCol).trimStart().startsWith('(');
    if (isDecl || isCall || !isShadowedByLocal(occ.line)) {
      results.push(occ);
    }
  }

  return results;
}
