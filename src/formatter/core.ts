export interface FormatOptions {
  tabSize: number;
  insertSpaces: boolean;
  printWidth?: number;
}

type TokKind = 'string' | 'comment' | 'ident' | 'number' | 'op' | 'punct' | 'attr';

interface Token {
  kind: TokKind;
  text: string;
}

const MULTI_OPS = ['..=', '==', '!=', '<=', '>=', '=>', '->', '??', '&&', '||', '+=', '-=', '*=', '/=', '..'];
const SPACE_BOTH_OPS = new Set([
  '=', '==', '!=', '<=', '>=', '=>', '->', '??', '&&', '||', '+=', '-=', '*=', '/=',
  '+', '*', '/', '%', '|',
]);
const NO_SPACE_BEFORE = new Set([',', ')', ']', ';', '?']);
const NO_SPACE_AFTER = new Set(['(', '[', '.', '@']);
const DOT_PREFIX_KEYWORDS = new Set(['if', 'else', 'match', 'is', 'let', 'return', 'break', 'fail', 'in']);
const CONTROL_PAREN_KEYWORDS = new Set(['if', 'else', 'match', 'loop', 'for', 'while', 'catch', 'is']);
const UNARY_PREV_OPS = new Set(['=', '==', '!=', '<', '>', '<=', '>=', '=>', '->', '??', '&&', '||', '+', '-', '*', '/', '%', '..', '..=', '+=', '-=', '*=', '/=']);
const GENERIC_PREV_KEYWORDS = new Set(['fn', 'struct', 'enum', 'trait', 'impl', 'type']);

function isIdentStart(ch: string): boolean {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_';
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= '0' && ch <= '9');
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9';
}

function isUpperStart(text: string): boolean {
  return text.length > 0 && text[0] >= 'A' && text[0] <= 'Z';
}

function tokenizeLine(line: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const n = line.length;

  while (i < n) {
    const ch = line[i];

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }

    // Line / doc comment
    if (ch === '/' && line[i + 1] === '/') {
      tokens.push({ kind: 'comment', text: line.slice(i).trimEnd() });
      break;
    }

    // Raw string r#"..."# (single-line handling; multi-line handled at line level)
    if (ch === 'r' && line[i + 1] === '#') {
      let j = i + 1;
      while (j < n && line[j] === '#') j++;
      if (line[j] === '"') {
        const hashes = '#'.repeat(j - (i + 1));
        const endMarker = `"${hashes}`;
        const closeIdx = line.indexOf(endMarker, j + 1);
        if (closeIdx !== -1) {
          tokens.push({ kind: 'string', text: line.slice(i, closeIdx + endMarker.length) });
          i = closeIdx + endMarker.length;
          continue;
        }
        tokens.push({ kind: 'string', text: line.slice(i) });
        break;
      }
    }

    // Double-quoted string (with escapes and nested ${...} quotes)
    if (ch === '"') {
      let j = i + 1;
      let interpDepth = 0;
      while (j < n) {
        const c = line[j];
        if (c === '\\') {
          j += 2;
          continue;
        }
        if (c === '$' && line[j + 1] === '{') {
          interpDepth++;
          j += 2;
          continue;
        }
        if (interpDepth > 0 && c === '}') {
          interpDepth--;
          j++;
          continue;
        }
        if (c === '"' && interpDepth === 0) {
          j++;
          break;
        }
        j++;
      }
      tokens.push({ kind: 'string', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Attribute @name
    if (ch === '@' && i + 1 < n && isIdentStart(line[i + 1])) {
      let j = i + 1;
      while (j < n && isIdentPart(line[j])) j++;
      tokens.push({ kind: 'attr', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      let j = i + 1;
      while (j < n && isIdentPart(line[j])) j++;
      tokens.push({ kind: 'ident', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Number
    if (isDigit(ch)) {
      let j = i + 1;
      if (ch === '0' && (line[j] === 'x' || line[j] === 'X' || line[j] === 'b' || line[j] === 'B' || line[j] === 'o' || line[j] === 'O')) {
        j++;
        while (j < n && /[0-9a-fA-F_]/.test(line[j])) j++;
      } else {
        while (j < n && (isDigit(line[j]) || line[j] === '_')) j++;
        if (line[j] === '.' && isDigit(line[j + 1] ?? '')) {
          j++;
          while (j < n && (isDigit(line[j]) || line[j] === '_')) j++;
        }
        if ((line[j] === 'e' || line[j] === 'E') && (isDigit(line[j + 1] ?? '') || ((line[j + 1] === '+' || line[j + 1] === '-') && isDigit(line[j + 2] ?? '')))) {
          j++;
          if (line[j] === '+' || line[j] === '-') j++;
          while (j < n && (isDigit(line[j]) || line[j] === '_')) j++;
        }
      }
      tokens.push({ kind: 'number', text: line.slice(i, j) });
      i = j;
      continue;
    }

    // Multi-char operators
    let matchedOp: string | undefined;
    for (const op of MULTI_OPS) {
      if (line.startsWith(op, i)) {
        matchedOp = op;
        break;
      }
    }
    if (matchedOp) {
      tokens.push({ kind: 'op', text: matchedOp });
      i += matchedOp.length;
      continue;
    }

    // Punctuation / single-char operator
    if ('{}[](),:;.?@'.includes(ch)) {
      tokens.push({ kind: 'punct', text: ch });
    } else {
      tokens.push({ kind: 'op', text: ch });
    }
    i++;
  }

  return tokens;
}

function isUnaryMinus(prev: Token | undefined): boolean {
  if (!prev) return true;
  if (prev.kind === 'op' && UNARY_PREV_OPS.has(prev.text)) return true;
  if (prev.kind === 'punct' && (prev.text === '(' || prev.text === '[' || prev.text === '{' || prev.text === ',' || prev.text === ':' || prev.text === ';')) {
    return true;
  }
  if (prev.kind === 'ident' && (prev.text === 'return' || prev.text === 'break' || prev.text === 'in' || prev.text === 'if' || prev.text === 'else' || prev.text === 'match')) {
    return true;
  }
  return false;
}

function looksLikeGenericStart(tokens: Token[], index: number): boolean {
  const prev = tokens[index - 1];
  const prev2 = tokens[index - 2];
  if (!prev || prev.kind !== 'ident') return false;
  if (prev2 && prev2.kind === 'ident' && GENERIC_PREV_KEYWORDS.has(prev2.text)) {
    return true;
  }
  if (isUpperStart(prev.text)) {
    return true;
  }
  return false;
}

function formatTokens(tokens: Token[]): string {
  if (tokens.length === 0) return '';

  let out = '';
  let genericDepth = 0;
  let braceInlineDepth = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = tokens[i - 1];
    const prev2 = tokens[i - 2];

    if (tok.text === '{') braceInlineDepth++;
    if (tok.text === '}' && braceInlineDepth > 0) braceInlineDepth--;

    const isGenericOpen = tok.kind === 'op' && tok.text === '<' && looksLikeGenericStart(tokens, i);
    const isGenericClose = tok.kind === 'op' && tok.text === '>' && genericDepth > 0;
    if (isGenericOpen) genericDepth++;

    if (i > 0 && prev) {
      let needSpace = false;

      if (tok.kind === 'comment') {
        needSpace = true;
      } else if (NO_SPACE_BEFORE.has(tok.text)) {
        needSpace = false;
      } else if (tok.text === '.') {
        // Keep `a.b` tight, but keep space before enum shorthand `.Some(x)` after `{`, `,`, `=`, `=>`, `is`, etc.
        needSpace =
          (prev.kind === 'punct' && (prev.text === '{' || prev.text === ',' || prev.text === ':' || prev.text === ';')) ||
          (prev.kind === 'op' && prev.text !== ')') ||
          (prev.kind === 'ident' && DOT_PREFIX_KEYWORDS.has(prev.text));
      } else if (isGenericOpen || isGenericClose) {
        needSpace = false;
      } else if (tok.kind === 'punct' && tok.text === ':') {
        needSpace = false;
      } else if (tok.kind === 'punct' && tok.text === '{') {
        // Keep `.{` tight for anonymous struct literals
        needSpace = prev.text !== '.' && prev.text !== '(' && prev.text !== '[';
      } else if (tok.kind === 'punct' && tok.text === '}') {
        // Single-line `{ ... }` gets padding space inside unless empty `{}`
        needSpace = prev.text !== '{';
      } else if (prev.text === '{') {
        needSpace = tok.text !== '}';
      } else if (prev.text === '<' && genericDepth > 0) {
        needSpace = false;
      } else if (prev.text === '>' && tok.text === '(') {
        needSpace = false;
      } else if (prev.text === ':' || prev.text === ',') {
        needSpace = true;
      } else if (prev.text === '..' || prev.text === '..=' || tok.text === '..' || tok.text === '..=') {
        // Keep range `0..n` tight; keep `..old` tight except after `,` or `{`
        needSpace = tok.text === '..' && (prev.text === ',' || prev.text === '{');
      } else if (prev.text === '-') {
        needSpace = !isUnaryMinus(prev2);
      } else if (tok.text === '-') {
        needSpace = !(prev.text === '(' || prev.text === '[' || prev.text === '.');
      } else if (SPACE_BOTH_OPS.has(tok.text) || SPACE_BOTH_OPS.has(prev.text)) {
        needSpace = true;
      } else if ((tok.text === '<' && !isGenericOpen) || (tok.text === '>' && !isGenericClose)) {
        needSpace = true;
      } else if ((prev.text === '<' && genericDepth === 0) || (prev.text === '>' && genericDepth === 0)) {
        needSpace = true;
      } else if (prev.text === '?') {
        needSpace = true;
      } else if (tok.text === '(') {
        needSpace = prev.kind === 'ident' && CONTROL_PAREN_KEYWORDS.has(prev.text);
      } else if (tok.text === '[') {
        needSpace = prev.text === ':' || prev.text === '->' || prev.text === '=>' || prev.text === ',' || prev.text === '=';
      } else if (NO_SPACE_AFTER.has(prev.text)) {
        needSpace = false;
      } else {
        needSpace = true;
      }

      if (prev.kind === 'comment') {
        needSpace = false;
      }
      if (needSpace) {
        out += ' ';
      }
    }

    out += tok.text;

    if (isGenericClose) genericDepth--;
  }

  return out;
}

function countIndentDelta(tokens: Token[]): { leadingClose: number; netDelta: number } {
  let leadingClose = 0;
  let started = false;
  let open = 0;
  let close = 0;

  for (const tok of tokens) {
    if (tok.kind === 'comment') break;
    const isOpen = tok.text === '{' || tok.text === '(' || tok.text === '[';
    const isClose = tok.text === '}' || tok.text === ')' || tok.text === ']';

    if (!started) {
      if (isClose) {
        leadingClose++;
        continue;
      }
      started = true;
    }

    if (isOpen) open++;
    else if (isClose) close++;
  }

  return { leadingClose, netDelta: open - close };
}

function splitTopLevelCommas(text: string): string[] {
  const parts: string[] = [];
  let cur = '';
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      cur += ch;
      if (ch === '\\' && i + 1 < text.length) {
        cur += text[++i];
      } else if (ch === '"') {
        inStr = false;
      }
      continue;
    }
    if (ch === '"') {
      inStr = true;
      cur += ch;
      continue;
    }
    if (ch === '(' || ch === '{' || ch === '[' || ch === '<') depth++;
    else if (ch === ')' || ch === '}' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      const t = cur.trim();
      if (t) parts.push(t);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = cur.trim();
  if (last) parts.push(last);
  return parts;
}

function wrapLongLine(
  indented: string,
  lineIndent: number,
  indentUnit: string,
  printWidth: number,
): string[] {
  if (indented.length <= printWidth || indented.trimStart().startsWith('//')) {
    return [indented];
  }
  const baseIndent = indentUnit.repeat(lineIndent);
  const innerIndent = indentUnit.repeat(lineIndent + 1);

  // Wrap long `fn name(a, b, c) ...` or `call(a, b, c)` parameter/argument list
  const openIdx = indented.indexOf('(');
  if (openIdx !== -1) {
    let depth = 0;
    let closeIdx = -1;
    let inStr = false;
    for (let i = openIdx; i < indented.length; i++) {
      const ch = indented[i];
      if (inStr) {
        if (ch === '\\') { i++; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') { inStr = true; continue; }
      if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth === 0) {
          closeIdx = i;
          break;
        }
      }
    }
    if (closeIdx > openIdx + 1) {
      const inside = indented.slice(openIdx + 1, closeIdx);
      const items = splitTopLevelCommas(inside);
      if (items.length >= 2) {
        const before = indented.slice(0, openIdx + 1);
        const after = indented.slice(closeIdx);
        return [
          before,
          ...items.map((item) => `${innerIndent}${item},`),
          `${baseIndent}${after}`,
        ];
      }
    }
  }

  // Wrap long single-line struct literals `Name { a: 1, b: 2, c: 3 }`
  const braceOpen = indented.indexOf('{');
  const braceClose = indented.lastIndexOf('}');
  if (braceOpen !== -1 && braceClose > braceOpen + 1) {
    const inside = indented.slice(braceOpen + 1, braceClose).trim();
    const items = splitTopLevelCommas(inside);
    if (items.length >= 2 && items.every((item) => item.includes(':') || item.startsWith('..'))) {
      const before = indented.slice(0, braceOpen + 1);
      const after = indented.slice(braceClose);
      return [
        before,
        ...items.map((item) => `${innerIndent}${item},`),
        `${baseIndent}${after}`,
      ];
    }
  }

  // Wrap long chained method calls `a.b().c().d()` (3+ segments)
  const chainParts: string[] = [];
  let segStart = 0;
  let d = 0;
  let inS = false;
  for (let i = 0; i < indented.length; i++) {
    const ch = indented[i];
    if (inS) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inS = false;
      continue;
    }
    if (ch === '"') { inS = true; continue; }
    if (ch === '(' || ch === '[' || ch === '{') d++;
    else if (ch === ')' || ch === ']' || ch === '}') d = Math.max(0, d - 1);
    else if (ch === '.' && d === 0 && i > 0 && indented[i - 1] === ')') {
      chainParts.push(indented.slice(segStart, i).trimEnd());
      segStart = i;
    }
  }
  if (chainParts.length >= 2) {
    chainParts.push(indented.slice(segStart).trimEnd());
    return [
      chainParts[0],
      ...chainParts.slice(1).map((p) => `${innerIndent}${p}`),
    ];
  }

  return [indented];
}

export function formatBlood(
  source: string,
  options: FormatOptions = { tabSize: 4, insertSpaces: true, printWidth: 100 },
): string {
  const indentUnit = options.insertSpaces ? ' '.repeat(Math.max(1, options.tabSize)) : '\t';
  const printWidth = options.printWidth ?? 100;
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];

  let indent = 0;
  let blankRun = 0;
  let inRawStringEnd: string | undefined;

  for (const rawLine of lines) {
    // Pass multi-line raw strings through completely untouched
    if (inRawStringEnd !== undefined) {
      out.push(rawLine);
      if (rawLine.includes(inRawStringEnd)) {
        inRawStringEnd = undefined;
      }
      blankRun = 0;
      continue;
    }

    const trimmed = rawLine.trim();
    if (trimmed.length === 0) {
      if (out.length > 0 && blankRun < 1) {
        out.push('');
        blankRun++;
      }
      continue;
    }
    blankRun = 0;

    // Detect start of an unclosed raw string on this line
    const rawMatch = trimmed.match(/\br(#+)"/);
    if (rawMatch) {
      const marker = `"${rawMatch[1]}`;
      const startPos = rawLine.indexOf(rawMatch[0]) + rawMatch[0].length;
      if (!rawLine.slice(startPos).includes(marker)) {
        out.push(indentUnit.repeat(indent) + trimmed);
        inRawStringEnd = marker;
        continue;
      }
    }

    const tokens = tokenizeLine(rawLine);
    const { leadingClose, netDelta } = countIndentDelta(tokens);
    if (leadingClose > 0 && out.length > 0 && out[out.length - 1] === '') {
      out.pop();
    }
    const lineIndent = Math.max(0, indent - leadingClose);
    const formatted = formatTokens(tokens);
    const indented = indentUnit.repeat(lineIndent) + formatted;

    out.push(...wrapLongLine(indented, lineIndent, indentUnit, printWidth));
    indent = Math.max(0, lineIndent + netDelta);
  }

  while (out.length > 0 && out[out.length - 1] === '') {
    out.pop();
  }

  return out.length === 0 ? '' : `${out.join('\n')}\n`;
}
