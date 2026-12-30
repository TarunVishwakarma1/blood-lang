export interface ScannedSymbol {
  name: string;
  file: string;
  kind: string;
  visibility: string;
  sig: string;
  doc?: string;
  params: string[];
  returnType?: string;
  needs?: string;
  fails?: string;
  snippet?: string;
}

function splitParams(inside: string): string[] {
  const params: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of inside) {
    if (ch === '(' || ch === '<' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === '>' || ch === ']' || ch === '}') depth--;
    if (ch === ',' && depth === 0) {
      const t = cur.trim();
      if (t) params.push(t);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const last = cur.trim();
  if (last) params.push(last);
  return params;
}

function makeFnSnippet(shortName: string, params: string[]): string {
  if (params.length === 0) return `${shortName}()`;
  const tabstops = params.map((p, idx) => {
    const name = p.split(':')[0]?.replace(/^(?:mut|move|view)\s+/, '').trim() || `arg${idx + 1}`;
    return `\${${idx + 1}:${name}}`;
  });
  return `${shortName}(${tabstops.join(', ')})`;
}

function stripBodyFromHeader(header: string): { sig: string; complete: boolean } {
  let depth = 0;
  let inStr = false;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i];
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
      continue;
    }
    if (ch === '{' && depth === 0) {
      const before = header.slice(0, i).trimEnd();
      if (/\b(?:needs|fails)$/.test(before)) {
        depth = 1;
        continue;
      }
      return { sig: before, complete: true };
    }
    if (ch === '{') depth++;
    else if (ch === '}' && depth > 0) depth--;
  }
  return { sig: header.trim(), complete: false };
}

/**
 * Fast, pure scanner that extracts namespaces, functions, methods, structs, enums,
 * traits, services, and type aliases from a `.blood` file — works even on unsaved
 * buffers or files with temporary syntax/type errors.
 */
export function scanBloodSource(source: string, relFile: string): ScannedSymbol[] {
  const symbols: ScannedSymbol[] = [];
  const lines = source.split(/\r?\n/);

  let currentNamespace = '';
  let docLines: string[] = [];
  let braceDepth = 0;
  let inRawStringEnd: string | undefined;

  const consumeDoc = (): string | undefined => {
    if (docLines.length === 0) return undefined;
    const text = docLines.map((l) => l.replace(/^\s*\/\/\/\s?/, '').trimEnd()).join('\n').trim();
    docLines = [];
    return text || undefined;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];

    if (inRawStringEnd !== undefined) {
      if (raw.includes(inRawStringEnd)) inRawStringEnd = undefined;
      continue;
    }

    const trimmed = raw.trim();
    if (!trimmed) {
      if (braceDepth === 0) docLines = [];
      continue;
    }

    if (braceDepth === 0 && trimmed.startsWith('///')) {
      docLines.push(trimmed);
      continue;
    }
    if (braceDepth === 0 && trimmed.startsWith('//')) {
      continue;
    }

    if (braceDepth === 0) {
      // `namespace a.b`
      const nsMatch = trimmed.match(/^namespace\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
      if (nsMatch) {
        currentNamespace = nsMatch[1];
        docLines = [];
      }

      // Skip `@derive(...)` prefix on same line
      const declText = trimmed.replace(/^(?:@[a-zA-Z_][a-zA-Z0-9_]*(?:\([^)]*\))?\s*)+/, '');

      // `pub fn name(...) ...` or `pub fn Type.method(...) ...`
      const fnMatch = declText.match(/^(?:(pub|priv)\s+)?fn\s+([a-zA-Z_][a-zA-Z0-9_.]*)\s*(?:<[^>]*>)?\s*\(/);
      if (fnMatch) {
        const visibility = fnMatch[1] ?? 'pub';
        const rawName = fnMatch[2];
        const fullName =
          currentNamespace && !rawName.startsWith(`${currentNamespace}.`)
            ? `${currentNamespace}.${rawName}`
            : rawName;
        const shortName = rawName.split('.').pop() ?? rawName;

        // Collect signature header up to the body `{` (skipping `needs { ... }` / `fails { ... }`)
        let header = declText;
        let j = i;
        while (j + 1 < lines.length && j - i < 8) {
          const hasBody = stripBodyFromHeader(header).complete;
          if (hasBody) break;
          j++;
          header += ` ${lines[j].trim()}`;
        }
        const sig = stripBodyFromHeader(header).sig.replace(/\s+/g, ' ').trim();

        const openIdx = sig.indexOf('(');
        let params: string[] = [];
        let tail = '';
        if (openIdx !== -1) {
          let depth = 0;
          let closeIdx = -1;
          for (let k = openIdx; k < sig.length; k++) {
            if (sig[k] === '(') depth++;
            else if (sig[k] === ')') {
              depth--;
              if (depth === 0) {
                closeIdx = k;
                break;
              }
            }
          }
          if (closeIdx !== -1) {
            params = splitParams(sig.slice(openIdx + 1, closeIdx));
            tail = sig.slice(closeIdx + 1);
          }
        }
        const retMatch = tail.match(/->\s*(.+?)(?=\s+(?:needs|fails|requires|ensures)\b|$)/);
        const needsMatch = tail.match(/\bneeds\s*\{([^}]*)\}/);
        const failsMatch = tail.match(/\bfails\s*\{([^}]*)\}/);

        symbols.push({
          name: fullName,
          file: relFile,
          kind: 'fn',
          visibility,
          sig,
          doc: consumeDoc(),
          params,
          returnType: retMatch ? retMatch[1].trim() : undefined,
          needs: needsMatch ? needsMatch[1].trim() : undefined,
          fails: failsMatch ? failsMatch[1].trim() : undefined,
          snippet: makeFnSnippet(shortName, params),
        });
      } else {
        // `struct` / `enum` / `trait` / `service` / `type`
        const typeMatch = declText.match(
          /^(?:(pub|priv)\s+)?(?:shareable\s+|extern\s+|linear\s+)*(struct|enum|trait|service|type)\s+([a-zA-Z_][a-zA-Z0-9_.]*)/,
        );
        if (typeMatch) {
          const visibility = typeMatch[1] ?? 'pub';
          const kind = typeMatch[2];
          const rawName = typeMatch[3];
          const fullName =
            currentNamespace && !rawName.startsWith(`${currentNamespace}.`)
              ? `${currentNamespace}.${rawName}`
              : rawName;
          const sig = declText.replace(/\{[\s\S]*$/, '').replace(/\s+/g, ' ').trim();
          symbols.push({
            name: fullName,
            file: relFile,
            kind,
            visibility,
            sig,
            doc: consumeDoc(),
            params: [],
          });
        } else if (!trimmed.startsWith('namespace') && !trimmed.startsWith('@')) {
          docLines = [];
        }
      }
    }

    // Track brace depth across lines (skipping strings and comments)
    let inStr = false;
    for (let c = 0; c < raw.length; c++) {
      const ch = raw[c];
      const next = raw[c + 1];
      if (inStr) {
        if (ch === '\\') {
          c++;
          continue;
        }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '/' && next === '/') break;
      if (ch === 'r' && next === '#') {
        let h = c + 1;
        while (h < raw.length && raw[h] === '#') h++;
        if (raw[h] === '"') {
          const marker = `"${'#'.repeat(h - (c + 1))}`;
          const close = raw.indexOf(marker, h + 1);
          if (close === -1) {
            inRawStringEnd = marker;
            break;
          }
          c = close + marker.length - 1;
          continue;
        }
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === '{') braceDepth++;
      else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    }
  }

  return symbols;
}
