export interface ParsedMember {
  label: string;
  fullName: string;
  kind: 'fn' | 'variant' | 'field';
  sig: string;
  doc: string;
  needs?: string;
  fails?: string;
  params: string[];
  returnType?: string;
  snippet?: string;
}

function findHeaderBody(text: string, declKind: 'service' | 'enum' | 'struct'): string | undefined {
  // Scan line-by-line skipping comments so words inside `///` docs never match.
  const regex = new RegExp(`^\\s*(?:@[a-zA-Z_][a-zA-Z0-9_]*(?:\\([^)]*\\))?\\s*)*(?:pub\\s+|priv\\s+)?(?:shareable\\s+|extern\\s+|linear\\s+)*\\b${declKind}\\b`);
  const lines = text.split(/\r?\n/);
  let offset = 0;
  let headerOffset = -1;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith('//') && regex.test(rawLine)) {
      headerOffset = offset;
      break;
    }
    offset += rawLine.length + 1;
  }
  if (headerOffset === -1) return undefined;

  const braceIdx = text.indexOf('{', headerOffset);
  if (braceIdx === -1) return undefined;
  const start = braceIdx + 1;
  let depth = 1;
  let inString = false;
  let inLineComment = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i);
      }
    }
  }
  return undefined;
}

function extractParams(sig: string): string[] {
  const openIdx = sig.indexOf('(');
  if (openIdx === -1) return [];
  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < sig.length; i++) {
    if (sig[i] === '(') depth++;
    else if (sig[i] === ')') {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }
  if (closeIdx <= openIdx + 1) return [];
  const inside = sig.slice(openIdx + 1, closeIdx);
  const params: string[] = [];
  let cur = '';
  let pDepth = 0;
  for (const ch of inside) {
    if (ch === '(' || ch === '<' || ch === '[' || ch === '{') pDepth++;
    else if (ch === ')' || ch === '>' || ch === ']' || ch === '}') pDepth--;
    if (ch === ',' && pDepth === 0) {
      const trimmed = cur.trim();
      if (trimmed) params.push(trimmed);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = cur.trim();
  if (last) params.push(last);
  return params;
}

function cleanDoc(lines: string[]): string {
  return lines
    .map((l) => l.replace(/^\s*\/\/\/\s?/, '').trimEnd())
    .join('\n')
    .trim();
}

/**
 * Splits a declaration body into top-level lines while skipping nested `{ ... }` bodies
 * (e.g., default method implementations inside a `service` block).
 */
function iterTopLevelItems(body: string): Array<{ doc: string; line: string }> {
  const results: Array<{ doc: string; line: string }> = [];
  const lines = body.split(/\r?\n/);
  let depth = 0;
  let docLines: string[] = [];
  let currentItem = '';

  const flush = () => {
    const trimmed = currentItem.trim();
    if (trimmed) {
      results.push({ doc: cleanDoc(docLines), line: trimmed });
      docLines = [];
      currentItem = '';
    }
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (depth === 0 && trimmed.startsWith('///')) {
      docLines.push(trimmed);
      continue;
    }
    if (depth === 0 && trimmed.startsWith('//')) {
      continue;
    }

    if (depth === 0) {
      currentItem = currentItem ? `${currentItem} ${trimmed}` : trimmed;
    }

    let inStr = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (inStr) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '/' && raw[i + 1] === '/') break;
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') depth = Math.max(0, depth - 1);
      else if (ch === ';' && depth === 0) {
        flush();
      }
    }

    // For structs/enums, a top-level item usually ends with `,` (or is complete at depth 0)
    if (depth === 0 && currentItem) {
      const endsWithComma = currentItem.trimEnd().endsWith(',');
      const isFnStart = /^(?:priv\s+|pub\s+)?fn\s/.test(currentItem);
      const endsWithBlock = currentItem.trimEnd().endsWith('}');
      if (endsWithComma || endsWithBlock || (isFnStart && currentItem.includes(')'))) {
        flush();
      }
    }
  }

  flush();
  return results;
}

function stripFnBody(raw: string): string {
  // Only strip a trailing implementation block `{ ... }` or orphan `{`, never `needs { ... }` / `fails { ... }`.
  let trimmed = raw.trim().replace(/;\s*$/, '').trim();
  if (trimmed.endsWith('{')) {
    trimmed = trimmed.slice(0, -1).trimEnd();
  }
  if (!trimmed.endsWith('}')) {
    return trimmed.replace(/\s+from$/, '').trimEnd();
  }
  let depth = 0;
  for (let i = trimmed.length - 1; i >= 0; i--) {
    const ch = trimmed[i];
    if (ch === '}') depth++;
    else if (ch === '{') {
      depth--;
      if (depth === 0) {
        const before = trimmed.slice(0, i).trimEnd();
        if (/\b(?:needs|fails)$/.test(before)) {
          return trimmed;
        }
        return before;
      }
    }
  }
  return trimmed;
}

export function parseShowMembers(
  fullName: string,
  kind: string,
  sourceText: string,
): ParsedMember[] {
  if (kind !== 'service' && kind !== 'enum' && kind !== 'struct') {
    return [];
  }
  const body = findHeaderBody(sourceText, kind);
  if (!body) return [];

  const members: ParsedMember[] = [];

  if (kind === 'service') {
    const items = iterTopLevelItems(body);
    for (const item of items) {
      const line = stripFnBody(item.line);
      if (/^priv\s+/.test(line)) continue;
      const fnMatch = line.match(/^(?:pub\s+)?fn\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*(?:<[^>]*>)?\s*\([\s\S]*$/);
      if (!fnMatch) continue;
      const name = fnMatch[1];
      const retMatch = line.match(/->\s*(.+?)(?=\s+(?:needs|fails|requires|ensures)\b|$)/);
      const needsMatch = line.match(/\bneeds\s*\{([^}]*)\}/);
      const failsMatch = line.match(/\bfails\s*\{([^}]*)\}/);
      const needsList = needsMatch ? needsMatch[1].trim() : '';
      const needs = needsList ? (needsList.includes(fullName) ? needsList : `${fullName}, ${needsList}`) : fullName;
      const params = extractParams(line);
      const sig = `${line.startsWith('fn ') ? line : line.replace(/^pub\s+/, '')} needs { ${needs} }`;

      const tabstops = params.map((p, idx) => {
        const pn = p.split(':')[0]?.replace(/^(?:mut|move|view)\s+/, '').trim() || `arg${idx + 1}`;
        return `\${${idx + 1}:${pn}}`;
      });

      members.push({
        label: name,
        fullName: `${fullName}.${name}`,
        kind: 'fn',
        sig: needsMatch ? line : sig,
        doc: item.doc,
        needs,
        fails: failsMatch ? failsMatch[1].trim() : undefined,
        params,
        returnType: retMatch ? retMatch[1].trim() : undefined,
        snippet: params.length === 0 ? `${name}()` : `${name}(${tabstops.join(', ')})`,
      });
    }
    return members;
  }

  if (kind === 'enum') {
    const items = iterTopLevelItems(body);
    for (const item of items) {
      const line = item.line.replace(/,\s*$/, '').trim();
      const structVar = line.match(/^([A-Z][a-zA-Z0-9_]*)\s*\{([^}]*)\}$/);
      if (structVar) {
        const vName = structVar[1];
        const fields = structVar[2]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const tabstops = fields.map((f, idx) => {
          const fn = f.split(':')[0]?.trim() || `f${idx + 1}`;
          return `${fn}: \${${idx + 1}:${fn}}`;
        });
        members.push({
          label: vName,
          fullName: `${fullName}.${vName}`,
          kind: 'variant',
          sig: `${fullName}.${line}`,
          doc: item.doc,
          params: fields,
          returnType: fullName,
          snippet: `${vName} { ${tabstops.join(', ')} }`,
        });
        continue;
      }
      const tupleVar = line.match(/^([A-Z][a-zA-Z0-9_]*)\s*\(([^)]*)\)$/);
      if (tupleVar) {
        const vName = tupleVar[1];
        const args = tupleVar[2]
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const tabstops = args.map((a, idx) => `\${${idx + 1}:${a.split(':')[0]?.trim() || `arg${idx + 1}`}}`);
        members.push({
          label: vName,
          fullName: `${fullName}.${vName}`,
          kind: 'variant',
          sig: `${fullName}.${line}`,
          doc: item.doc,
          params: args,
          returnType: fullName,
          snippet: `${vName}(${tabstops.join(', ')})`,
        });
        continue;
      }
      const unitVar = line.match(/^([A-Z][a-zA-Z0-9_]*)$/);
      if (unitVar) {
        const vName = unitVar[1];
        members.push({
          label: vName,
          fullName: `${fullName}.${vName}`,
          kind: 'variant',
          sig: `${fullName}.${vName}`,
          doc: item.doc,
          params: [],
          returnType: fullName,
        });
      }
    }
    return members;
  }

  // struct
  const items = iterTopLevelItems(body);
  for (const item of items) {
    const line = item.line.replace(/,\s*$/, '').trim();
    const fieldMatch = line.match(/^(?:pub\s+|priv\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*(.+)$/);
    if (!fieldMatch) continue;
    const fName = fieldMatch[1];
    const fType = fieldMatch[2].replace(/\s*=.*$/, '').trim();
    members.push({
      label: fName,
      fullName: `${fullName}.${fName}`,
      kind: 'field',
      sig: `${fName}: ${fType}`,
      doc: item.doc,
      params: [],
      returnType: fType,
    });
  }
  return members;
}
