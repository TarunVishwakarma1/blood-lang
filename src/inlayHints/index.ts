import * as vscode from 'vscode';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

function shortTypeName(full: string): string {
  const parts = full.trim().split('.');
  return parts[parts.length - 1] || full.trim();
}

function splitCallArgs(inside: string): Array<{ text: string; offset: number }> {
  const args: Array<{ text: string; offset: number }> = [];
  let start = 0;
  let depth = 0;
  let inStr = false;

  for (let i = 0; i < inside.length; i++) {
    const ch = inside[i];
    if (inStr) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '(' || ch === '[' || ch === '{' || ch === '<') depth++;
    else if (ch === ')' || ch === ']' || ch === '}' || ch === '>') depth = Math.max(0, depth - 1);
    else if (ch === ',' && depth === 0) {
      const slice = inside.slice(start, i);
      const lead = slice.length - slice.trimStart().length;
      if (slice.trim()) args.push({ text: slice.trim(), offset: start + lead });
      start = i + 1;
    }
  }
  const tail = inside.slice(start);
  const lead = tail.length - tail.trimStart().length;
  if (tail.trim()) args.push({ text: tail.trim(), offset: start + lead });
  return args;
}

function inferExprType(rhsRaw: string, index: BloodWorkspaceIndex): string | undefined {
  const rhs = rhsRaw.trim().replace(/\?$/, '').trim();
  if (!rhs) return undefined;
  if (rhs.startsWith('"') || rhs.startsWith('r#')) return 'str';
  if (rhs.startsWith('true') || rhs.startsWith('false')) return 'bool';
  if (/^-?\d[\d_]*\.\d+/.test(rhs)) return 'f64';
  if (/^-?\d[\d_]*$/.test(rhs)) return 'u64';
  if (rhs.startsWith('[')) return '[_]';
  if (rhs.startsWith('Vec.new')) return 'Vec<_>';
  if (rhs.startsWith('Map.new')) return 'Map<_, _>';
  if (rhs.startsWith('Set.new')) return 'Set<_>';
  if (rhs.startsWith('Bytes.new') || rhs.startsWith('std.bytes.Bytes.new')) return 'Bytes';
  const callMatch = rhs.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(/);
  if (callMatch) {
    const sym = index.resolveSymbolBySuffix(callMatch[1]);
    if (sym?.returnType) return sym.returnType;
  }
  return undefined;
}

export function registerBloodInlayHints(index: BloodWorkspaceIndex): vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const sub = index.onDidUpdate(() => emitter.fire());

  const provider = vscode.languages.registerInlayHintsProvider(
    { scheme: 'file', language: 'blood' },
    {
      onDidChangeInlayHints: emitter.event,
      provideInlayHints(document, range) {
        const config = vscode.workspace.getConfiguration('blood');
        if (!config.get<boolean>('inlayHints.enabled', true)) return [];

        const showTypes = config.get<boolean>('inlayHints.types', true);
        const showParams = config.get<boolean>('inlayHints.parameters', true);
        const showEffects = config.get<boolean>('inlayHints.effects', true);

        const hints: vscode.InlayHint[] = [];

        for (let lineIdx = range.start.line; lineIdx <= range.end.line; lineIdx++) {
          const line = document.lineAt(lineIdx).text;
          const trimmed = line.trim();
          if (trimmed.startsWith('//')) continue;

          // 1. Inferred type on `let name = expr`
          if (showTypes) {
            const letMatch = line.match(/\blet\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/);
            if (letMatch && letMatch.index !== undefined) {
              const name = letMatch[1];
              const rhs = letMatch[2].replace(/\/\/.*$/, '');
              const inferred = inferExprType(rhs, index);
              if (inferred) {
                const nameCol = line.indexOf(name, letMatch.index + 3) + name.length;
                const hint = new vscode.InlayHint(
                  new vscode.Position(lineIdx, nameCol),
                  `: ${inferred}`,
                  vscode.InlayHintKind.Type,
                );
                const base = inferred.split('<')[0]?.trim() ?? inferred;
                if (['u8', 'u16', 'u32', 'u64', 'i8', 'i16', 'i32', 'i64', 'f32', 'f64', 'bool'].includes(base)) {
                  hint.tooltip = `Ownership: Copy (${base})`;
                } else if (['str', 'Vec', 'Map', 'Set', 'OrderedMap', 'Bytes', 'Box'].includes(base)) {
                  hint.tooltip = `Ownership: affine — borrow by default, \`move\` or \`.clone()\` to transfer (${base})`;
                }
                hint.paddingLeft = false;
                hints.push(hint);
              }
            }
          }

          // Skip function declarations for call-site parameter/effect hints
          if (/^\s*(?:pub\s+|priv\s+)?fn\s/.test(line)) continue;

          // 2. Call-site parameter hints + Blood `needs` / `fails` effect badges
          const callRegex = /([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(/g;
          let match: RegExpExecArray | null;
          while ((match = callRegex.exec(line)) !== null) {
            const callee = match[1];
            if (['if', 'match', 'loop', 'for', 'while', 'return', 'catch', 'assert'].includes(callee)) {
              continue;
            }
            // Skip occurrences inside string literals
            const before = line.slice(0, match.index);
            const quoteCount = (before.match(/(?<!\\)"/g) ?? []).length;
            if (quoteCount % 2 === 1) continue;

            const sym = index.resolveSymbolBySuffix(callee);
            if (!sym || sym.kind !== 'fn') continue;

            const openIdx = match.index + match[0].length - 1;
            let depth = 1;
            let closeIdx = -1;
            let inStr = false;
            for (let k = openIdx + 1; k < line.length; k++) {
              const ch = line[k];
              if (inStr) {
                if (ch === '\\') { k++; continue; }
                if (ch === '"') inStr = false;
                continue;
              }
              if (ch === '"') { inStr = true; continue; }
              if (ch === '(') depth++;
              else if (ch === ')') {
                depth--;
                if (depth === 0) {
                  closeIdx = k;
                  break;
                }
              }
            }
            if (closeIdx === -1) continue;

            if (showParams && sym.params.length > 0) {
              const args = splitCallArgs(line.slice(openIdx + 1, closeIdx));
              for (let a = 0; a < Math.min(args.length, sym.params.length); a++) {
                const rawParam = sym.params[a];
                const paramName = rawParam.split(':')[0]?.replace(/^(?:mut|move|view)\s+/, '').trim();
                if (!paramName || paramName.startsWith('_')) continue;
                const argText = args[a].text;
                if (argText === paramName || argText.startsWith(`${paramName}:`)) continue;

                const hint = new vscode.InlayHint(
                  new vscode.Position(lineIdx, openIdx + 1 + args[a].offset),
                  `${paramName}: `,
                  vscode.InlayHintKind.Parameter,
                );
                hint.paddingRight = false;
                hints.push(hint);
              }
            }

            if (showEffects && (sym.needs || sym.fails)) {
              const badges: string[] = [];
              if (sym.needs) {
                badges.push(`needs ${sym.needs.split(',').map(shortTypeName).join(', ')}`);
              }
              if (sym.fails) {
                badges.push(`fails ${sym.fails.split(',').map(shortTypeName).join(', ')}`);
              }
              let endCol = closeIdx + 1;
              if (line[endCol] === '?') endCol++;
              const hint = new vscode.InlayHint(
                new vscode.Position(lineIdx, endCol),
                ` [${badges.join(' · ')}]`,
              );
              hint.tooltip = `Effect signature of \`${sym.name}\`: ${sym.sig}`;
              hint.paddingLeft = true;
              hints.push(hint);
            }
          }
        }

        return hints;
      },
    },
  );

  return vscode.Disposable.from(emitter, sub, provider);
}
