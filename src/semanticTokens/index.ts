import * as vscode from 'vscode';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

const TOKEN_TYPES = [
  'namespace',
  'type',
  'struct',
  'enum',
  'interface',
  'function',
  'method',
  'parameter',
  'variable',
  'property',
  'enumMember',
] as const;

const TOKEN_MODIFIERS = ['mutable', 'defaultLibrary'] as const;

const LEGEND = new vscode.SemanticTokensLegend([...TOKEN_TYPES], [...TOKEN_MODIFIERS]);

function encodeMods(mods: string[]): number {
  let mask = 0;
  for (const mod of mods) {
    const idx = (TOKEN_MODIFIERS as readonly string[]).indexOf(mod);
    if (idx !== -1) mask |= 1 << idx;
  }
  return mask;
}

function buildTokensForLines(
  document: vscode.TextDocument,
  startLine: number,
  endLine: number,
  index: BloodWorkspaceIndex,
): vscode.SemanticTokens {
  const builder = new vscode.SemanticTokensBuilder(LEGEND);
  const mutableVars = new Set<string>();
  const namespaces = new Set(index.getRootNamespaces());

  // Light scan slightly above `startLine` so `mut` params remain highlighted when scrolling mid-function
  const lookbackStart = Math.max(0, startLine - 150);
  const mutParamRegex = /\bmut\s+([a-zA-Z_][a-zA-Z0-9_]*)/g;
  for (let i = lookbackStart; i < startLine; i++) {
    const line = document.lineAt(i).text;
    let m: RegExpExecArray | null;
    mutParamRegex.lastIndex = 0;
    while ((m = mutParamRegex.exec(line)) !== null) {
      mutableVars.add(m[1]);
    }
  }

  const last = Math.min(document.lineCount - 1, endLine);
  for (let lineIdx = Math.max(0, startLine); lineIdx <= last; lineIdx++) {
    const line = document.lineAt(lineIdx).text;
    const trimmed = line.trim();
    if (trimmed.startsWith('//')) continue;

    let m: RegExpExecArray | null;
    mutParamRegex.lastIndex = 0;
    while ((m = mutParamRegex.exec(line)) !== null) {
      mutableVars.add(m[1]);
    }

    let inStr = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inStr) {
        if (ch === '\\') { i++; continue; }
        if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '/' && line[i + 1] === '/') break;
      if (ch === '"') { inStr = true; continue; }

      if (/[a-zA-Z_]/.test(ch)) {
        const start = i;
        while (i < line.length && /[a-zA-Z0-9_.]/.test(line[i])) i++;
        const token = line.slice(start, i);
        i--;

        if (token.includes('.')) {
          const sym = index.getSymbol(token);
          const parts = token.split('.');
          let col = start;
          for (let p = 0; p < parts.length; p++) {
            const part = parts[p];
            if (!part) { col += 1; continue; }
            const isLast = p === parts.length - 1;
            const mods: string[] = parts[0] === 'std' ? ['defaultLibrary'] : [];

            if (!isLast) {
              const partial = parts.slice(0, p + 1).join('.');
              const partialSym = index.getSymbol(partial);
              const typeName =
                partialSym?.kind === 'service' || partialSym?.kind === 'trait'
                  ? 'interface'
                  : partialSym?.kind === 'struct'
                    ? 'struct'
                    : partialSym?.kind === 'enum'
                      ? 'enum'
                      : 'namespace';
              builder.push(lineIdx, col, part.length, TOKEN_TYPES.indexOf(typeName), encodeMods(mods));
            } else if (sym) {
              const typeName =
                sym.kind === 'fn'
                  ? 'function'
                  : sym.kind === 'service' || sym.kind === 'trait'
                    ? 'interface'
                    : sym.kind === 'struct'
                      ? 'struct'
                      : sym.kind === 'enum'
                        ? 'enum'
                        : sym.kind === 'variant'
                          ? 'enumMember'
                          : sym.kind === 'field'
                            ? 'property'
                            : 'type';
              builder.push(lineIdx, col, part.length, TOKEN_TYPES.indexOf(typeName), encodeMods(mods));
            } else if (/^[A-Z]/.test(part)) {
              builder.push(lineIdx, col, part.length, TOKEN_TYPES.indexOf('type'), encodeMods(mods));
            } else {
              builder.push(lineIdx, col, part.length, TOKEN_TYPES.indexOf('method'), encodeMods(mods));
            }
            col += part.length + 1;
          }
        } else if (namespaces.has(token) && token !== 'self') {
          const mods = token === 'std' ? ['defaultLibrary'] : [];
          builder.push(lineIdx, start, token.length, TOKEN_TYPES.indexOf('namespace'), encodeMods(mods));
        } else if (mutableVars.has(token)) {
          builder.push(lineIdx, start, token.length, TOKEN_TYPES.indexOf('variable'), encodeMods(['mutable']));
        }
      }
    }
  }

  return builder.build();
}

/**
 * Uses VS Code's range-based semantic tokens provider so files of ANY size (even 50k+ lines)
 * are tokenized lazily for the visible viewport only — zero full-file stall.
 */
export function registerBloodSemanticTokens(index: BloodWorkspaceIndex): vscode.Disposable {
  return vscode.languages.registerDocumentRangeSemanticTokensProvider(
    { scheme: 'file', language: 'blood' },
    {
      provideDocumentRangeSemanticTokens(document, range) {
        return buildTokensForLines(document, range.start.line, range.end.line, index);
      },
    },
    LEGEND,
  );
}
