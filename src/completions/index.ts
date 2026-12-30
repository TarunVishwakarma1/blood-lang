import * as vscode from 'vscode';
import {
  ATTRIBUTES,
  COMMON_DOT_VARIANTS,
  type MethodDoc,
  NUMERIC_METHODS,
  PRELUDE_TYPES,
  STATIC_TYPE_MEMBERS,
  TYPE_METHODS,
} from '../index/stdlibCatalog.js';
import type { BloodSymbol, BloodWorkspaceIndex } from '../index/workspaceIndex.js';

const KEYWORDS = [
  'namespace', 'pub', 'priv', 'fn', 'struct', 'enum', 'trait', 'impl', 'type', 'where',
  'let', 'mut', 'move', 'view', 'linear', 'needs', 'fails', 'provide', 'requires', 'ensures',
  'from', 'fail', 'try', 'catch', 'defer', 'errdefer', 'if', 'else', 'is', 'match', 'for',
  'in', 'loop', 'break', 'continue', 'return', 'test', 'assert', 'true', 'false', 'self', 'Self',
];

const SNIPPETS: Array<{ label: string; insert: string; detail: string }> = [
  { label: 'fn', insert: 'fn ${1:name}(${2}) -> ${3:()} {\n    ${0}\n}', detail: 'Function definition' },
  { label: 'pub fn', insert: 'pub fn ${1:name}(${2}) -> ${3:()} {\n    ${0}\n}', detail: 'Public function definition' },
  { label: 'pub fn main', insert: 'pub fn main() needs { std.sys.Stdio } fails { std.sys.IoError } {\n    ${0}\n}', detail: 'Main entry function with Stdio & IoError' },
  { label: 'test', insert: 'test "${1:name}" {\n    assert ${0}\n}', detail: 'Test block' },
  { label: 'struct', insert: 'pub struct ${1:Name} {\n    ${2:field}: ${3:str},\n}', detail: 'Struct definition' },
  { label: 'enum', insert: '@derive(Copy, Eq, Show)\npub enum ${1:Name} {\n    ${2:Variant},\n}', detail: 'Enum definition' },
  { label: 'match', insert: 'match ${1:value} {\n    ${2:.Some(v)} => ${3:v},\n    ${4:_} => ${0},\n}', detail: 'Exhaustive match expression' },
  { label: 'try', insert: 'try {\n    ${1:expr}?\n} catch {\n    ${2:std.sys.IoError { .. \\}} => ${0},\n}', detail: 'Try / catch block' },
  { label: 'for', insert: 'for ${1:item} in ${2:items} {\n    ${0}\n}', detail: 'For loop' },
  { label: 'loop', insert: 'loop (${1:i}: u64 = 0) {\n    if ${2:i >= n} { break }\n    continue(${1:i} + 1)\n}', detail: 'Stateful loop expression' },
  { label: 'let else', insert: 'let .Some(${1:v}) = ${2:opt} else { return }\n${0}', detail: 'Refutable let-else binding' },
  { label: 'println', insert: 'std.sys.Stdio.write_out("${1:hello}\\n")?', detail: 'Write line to stdout' },
];

function getDocumentNamespace(document: vscode.TextDocument, upToLine: number): string {
  let ns = '';
  for (let i = 0; i <= Math.min(upToLine, document.lineCount - 1); i++) {
    const match = document.lineAt(i).text.match(/^\s*namespace\s+([a-zA-Z_][a-zA-Z0-9_.]*)/);
    if (match) ns = match[1];
  }
  return ns;
}

function collectLocalsInScope(
  document: vscode.TextDocument,
  position: vscode.Position,
): Array<{ name: string; detail: string }> {
  const locals: Array<{ name: string; detail: string }> = [];
  const seen = new Set<string>();
  const add = (name: string, detail: string) => {
    if (!name || name === '_' || !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name) || seen.has(name)) return;
    seen.add(name);
    locals.push({ name, detail });
  };

  // Walk backwards tracking relative brace depth so closed sibling blocks stay out of scope
  let depth = 0;
  for (let i = Math.min(position.line, document.lineCount - 1); i >= 0; i--) {
    const raw = document.lineAt(i).text;
    const text = i === position.line ? raw.slice(0, position.character) : raw;
    const stripped = text.replace(/\/\/.*$/, '');

    // Only collect bindings visible at depth <= 0 (current or enclosing block)
    if (depth <= 0) {
      // `let x = ...` or `let .Some(x) = ...`
      const letSimple = stripped.match(/^\s*let\s+([a-zA-Z_][a-zA-Z0-9_]*)\b/);
      if (letSimple) add(letSimple[1], 'local variable');
      const letPat = stripped.match(/^\s*let\s+\.[A-Z][a-zA-Z0-9_]*\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (letPat) add(letPat[1], 'pattern binding');

      // `for item in ...`
      const forMatch = stripped.match(/\bfor\s+(?:mut\s+|move\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s+in\b/);
      if (forMatch) add(forMatch[1], 'loop variable');

      // `if x is .Some(v)` / `loop (i: u64 = 0, acc: u64 = 0)`
      const ifIsMatch = stripped.match(/\bis\s+\.[A-Z][a-zA-Z0-9_]*\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (ifIsMatch) add(ifIsMatch[1], 'pattern binding');
      const loopMatch = stripped.match(/\bloop\s*\(([^)]*)\)/);
      if (loopMatch) {
        for (const part of loopMatch[1].split(',')) {
          const v = part.trim().split(/[:=]/)[0]?.trim();
          if (v) add(v, 'loop state');
        }
      }
    }

    // Stop at enclosing function header and extract its parameters
    if (/^\s*(?:pub\s+|priv\s+)?fn\s/.test(stripped)) {
      const pOpen = stripped.indexOf('(');
      const pClose = stripped.indexOf(')', pOpen + 1);
      if (pOpen !== -1 && pClose !== -1) {
        for (const rawParam of stripped.slice(pOpen + 1, pClose).split(',')) {
          const pName = rawParam.trim().split(':')[0]?.replace(/^(?:mut|move|view)\s+/, '').trim();
          if (pName) add(pName, 'parameter');
        }
      }
      break;
    }

    // Adjust brace depth backwards (excluding string literals roughly)
    const noStr = stripped.replace(/"(?:\\.|[^"\\])*"/g, '""');
    for (let c = noStr.length - 1; c >= 0; c--) {
      if (noStr[c] === '}') depth++;
      else if (noStr[c] === '{') depth--;
    }
  }

  return locals;
}

function isInsideStringLiteral(linePrefix: string): boolean {
  let inStr = false;
  for (let i = 0; i < linePrefix.length; i++) {
    const ch = linePrefix[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '"') inStr = !inStr;
  }
  return inStr;
}

function formatSymbolMarkdown(sym: BloodSymbol): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.appendCodeblock(sym.sig, 'blood');
  if (sym.needs) md.appendMarkdown(`\n**needs:** \`{ ${sym.needs} }\``);
  if (sym.fails) md.appendMarkdown(`\n**fails:** \`{ ${sym.fails} }\``);
  if (sym.doc) md.appendMarkdown(`\n\n${sym.doc}`);
  return md;
}

function normalizeBaseType(raw: string): string {
  const trimmed = raw.trim().replace(/^(?:view|mut|move)\s+/, '');
  const genericIdx = trimmed.indexOf('<');
  const noGen = genericIdx !== -1 ? trimmed.slice(0, genericIdx).trim() : trimmed;
  if (noGen.startsWith('[') && noGen.endsWith(']')) return 'Vec';
  if (noGen === 'std.bytes.Bytes' || noGen === 'Bytes') return 'Bytes';
  if (noGen === 'std.Vec' || noGen === 'Vec') return 'Vec';
  if (noGen === 'std.Map' || noGen === 'Map' || noGen === 'std.OrderedMap' || noGen === 'OrderedMap') return 'Map';
  if (noGen === 'std.Set' || noGen === 'Set') return 'Set';
  if (noGen === 'Option') return 'Option';
  if (noGen === 'Result') return 'Result';
  if (noGen === 'str') return 'str';
  return noGen;
}

function isNumericType(t: string): boolean {
  return /^(?:u8|u16|u32|u64|i8|i16|i32|i64|f32|f64)$/.test(t);
}

function inferReceiverType(
  document: vscode.TextDocument,
  position: vscode.Position,
  receiverExpr: string,
  index: BloodWorkspaceIndex,
): string | undefined {
  const expr = receiverExpr.trim();
  if (!expr) return undefined;

  if (expr.endsWith('"')) return 'str';
  if (expr.endsWith(']')) return 'Vec';
  if (/^\d[\d_]*(?:\.\d+)?$/.test(expr)) return 'u64';

  const callMatch = expr.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)\([^()]*\)$/);
  if (callMatch) {
    const callee = callMatch[1];
    if (callee === 'Vec.new' || callee === 'Vec.with_capacity' || callee === 'Vec.filled') return 'Vec';
    if (callee === 'Map.new' || callee === 'OrderedMap.new' || callee === 'std.OrderedMap.new') return 'Map';
    if (callee === 'Set.new') return 'Set';
    if (callee === 'Bytes.new' || callee === 'Bytes.with_capacity' || callee === 'std.bytes.Bytes.new') return 'Bytes';
    const sym = index.resolveSymbolBySuffix(callee);
    if (sym?.returnType) return normalizeBaseType(sym.returnType);
    return undefined;
  }

  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(expr)) {
    for (let i = position.line; i >= 0; i--) {
      const line = document.lineAt(i).text;
      const typedLet = line.match(new RegExp(`\\blet\\s+${expr}\\s*:\\s*([^=]+)`));
      if (typedLet) return normalizeBaseType(typedLet[1]);

      const letInit = line.match(new RegExp(`\\blet\\s+${expr}\\s*=\\s*(.+)$`));
      if (letInit) {
        const rhs = letInit[1].trim().replace(/\?$/, '');
        if (rhs.startsWith('"') || rhs.startsWith('r#')) return 'str';
        if (rhs.startsWith('[')) return 'Vec';
        if (/^\d/.test(rhs)) return 'u64';
        if (rhs.startsWith('true') || rhs.startsWith('false')) return 'bool';
        if (rhs.startsWith('Vec.')) return 'Vec';
        if (rhs.startsWith('Map.') || rhs.startsWith('OrderedMap.') || rhs.startsWith('std.OrderedMap.')) return 'Map';
        if (rhs.startsWith('Set.')) return 'Set';
        if (rhs.startsWith('Bytes.') || rhs.startsWith('std.bytes.Bytes.')) return 'Bytes';
        if (rhs.startsWith('Option.') || rhs.startsWith('.Some') || rhs.startsWith('.None')) return 'Option';
        if (rhs.startsWith('Result.') || rhs.startsWith('.Ok') || rhs.startsWith('.Err')) return 'Result';
        const rhsCall = rhs.match(/^([a-zA-Z_][a-zA-Z0-9_.]*)\s*\(/);
        if (rhsCall) {
          const sym = index.resolveSymbolBySuffix(rhsCall[1]);
          if (sym?.returnType) return normalizeBaseType(sym.returnType);
        }
      }

      const paramMatch = line.match(new RegExp(`(?:^|[(,]\\s*)(?:mut\\s+|move\\s+)?${expr}\\s*:\\s*([^,)=]+)`));
      if (paramMatch) return normalizeBaseType(paramMatch[1]);
    }
  }

  return undefined;
}

function methodDocToItem(m: MethodDoc, sortPrefix = '0'): vscode.CompletionItem {
  const item = new vscode.CompletionItem(
    m.name,
    m.kind === 'variant'
      ? vscode.CompletionItemKind.EnumMember
      : m.kind === 'fn'
        ? vscode.CompletionItemKind.Function
        : vscode.CompletionItemKind.Method,
  );
  item.detail = m.sig;
  const md = new vscode.MarkdownString();
  md.appendCodeblock(m.sig, 'blood');
  if (m.needs) md.appendMarkdown(`\n**needs:** \`{ ${m.needs} }\``);
  if (m.fails) md.appendMarkdown(`\n**fails:** \`{ ${m.fails} }\``);
  md.appendMarkdown(`\n\n${m.doc}`);
  item.documentation = md;
  if (m.snippet) item.insertText = new vscode.SnippetString(m.snippet);
  item.sortText = `${sortPrefix}_${m.name}`;
  return item;
}

function symbolToItem(label: string, sym: BloodSymbol, sortPrefix = '1'): vscode.CompletionItem {
  const kind =
    sym.kind === 'fn'
      ? vscode.CompletionItemKind.Function
      : sym.kind === 'service'
        ? vscode.CompletionItemKind.Interface
        : sym.kind === 'struct'
          ? vscode.CompletionItemKind.Struct
          : sym.kind === 'enum'
            ? vscode.CompletionItemKind.Enum
            : sym.kind === 'variant'
              ? vscode.CompletionItemKind.EnumMember
              : sym.kind === 'field'
                ? vscode.CompletionItemKind.Field
                : sym.kind === 'trait'
                  ? vscode.CompletionItemKind.Interface
                  : sym.kind === 'layer'
                    ? vscode.CompletionItemKind.Class
                    : vscode.CompletionItemKind.Variable;

  const item = new vscode.CompletionItem(label, kind);
  item.detail = sym.sig;
  item.documentation = formatSymbolMarkdown(sym);
  const shortName = sym.name.split('.').pop() ?? sym.name;
  if (sym.snippet) {
    const insertSnippet =
      label !== shortName && sym.snippet.startsWith(shortName)
        ? label + sym.snippet.slice(shortName.length)
        : sym.snippet;
    item.insertText = new vscode.SnippetString(insertSnippet);
  } else if (sym.kind === 'fn') {
    if (sym.params.length === 0) {
      item.insertText = new vscode.SnippetString(`${label}()`);
    } else {
      const tabstops = sym.params.map((p, idx) => {
        const paramName = p.split(':')[0]?.replace(/^(?:mut|move|view)\s+/, '').trim() || `arg${idx + 1}`;
        return `\${${idx + 1}:${paramName}}`;
      });
      item.insertText = new vscode.SnippetString(`${label}(${tabstops.join(', ')})`);
    }
  }
  item.sortText = `${sortPrefix}_${label}`;
  return item;
}

function extractDotReceiver(linePrefix: string): { receiver: string; partial: string } | undefined {
  const lastDot = linePrefix.lastIndexOf('.');
  if (lastDot === -1) return undefined;
  const partial = linePrefix.slice(lastDot + 1);
  if (!/^[a-zA-Z0-9_]*$/.test(partial)) return undefined;

  const before = linePrefix.slice(0, lastDot);
  if (before.length === 0 || /[\s({[,=:;>]$/.test(before)) {
    return { receiver: '', partial };
  }
  if (before.endsWith('"')) return { receiver: '""', partial };
  if (before.endsWith(']')) return { receiver: '[]', partial };
  if (before.endsWith(')')) {
    let depth = 0;
    let i = before.length - 1;
    while (i >= 0) {
      if (before[i] === ')') depth++;
      else if (before[i] === '(') {
        depth--;
        if (depth === 0) break;
      }
      i--;
    }
    if (i >= 0) {
      const calleeBefore = before.slice(0, i);
      const calleeMatch = calleeBefore.match(/([a-zA-Z_][a-zA-Z0-9_.]*)$/);
      if (calleeMatch) return { receiver: before.slice(calleeMatch.index ?? i), partial };
    }
  }
  const pathMatch = before.match(/([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)*)$/);
  if (pathMatch) return { receiver: pathMatch[1], partial };
  return undefined;
}

function isVisibleFromNamespace(sym: BloodSymbol, currentNs: string): boolean {
  if (sym.isStd || sym.visibility !== 'priv') return true;
  if (!currentNs) return false;
  return sym.name.startsWith(`${currentNs}.`);
}

export function registerBloodCompletions(index: BloodWorkspaceIndex): vscode.Disposable {
  return vscode.languages.registerCompletionItemProvider(
    { scheme: 'file', language: 'blood' },
    {
      async provideCompletionItems(document, position) {
        await index.ensureWorkspaceReady(document.uri.fsPath);
        const linePrefix = document.lineAt(position).text.slice(0, position.character);
        const currentNs = getDocumentNamespace(document, position.line);

        // 0. String interpolation completions (`"$var"` or `"${var}"`)
        if (isInsideStringLiteral(linePrefix)) {
          const interpMatch = linePrefix.match(/\$(?:\{)?([a-zA-Z_][a-zA-Z0-9_]*)?$/);
          if (interpMatch) {
            return collectLocalsInScope(document, position).map((local) => {
              const item = new vscode.CompletionItem(local.name, vscode.CompletionItemKind.Variable);
              item.detail = `${local.detail} (interpolation)`;
              return item;
            });
          }
          return [];
        }

        // 1. `@attribute` completions
        if (/@[a-zA-Z0-9_]*$/.test(linePrefix)) {
          return ATTRIBUTES.map((attr) => {
            const item = new vscode.CompletionItem(`@${attr.name}`, vscode.CompletionItemKind.Keyword);
            item.insertText = new vscode.SnippetString(attr.snippet);
            item.documentation = new vscode.MarkdownString(attr.doc);
            item.filterText = attr.name;
            return item;
          });
        }

        // 2. Dot completions (`foo.bar.`, `foo(std.sys.Stdio.`, `s.`, `"abc".`, `greet().`, or `.Some`)
        const dot = extractDotReceiver(linePrefix);
        if (dot) {
          const { receiver } = dot;
          if (!receiver) {
            return COMMON_DOT_VARIANTS.map((v) => {
              const item = new vscode.CompletionItem(v.name, vscode.CompletionItemKind.EnumMember);
              if (v.snippet) item.insertText = new vscode.SnippetString(v.snippet);
              item.detail = v.doc;
              return item;
            });
          }

          if (/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(receiver)) {
            await index.ensureExpanded(receiver);
          }

          const items: vscode.CompletionItem[] = [];
          const seen = new Set<string>();

          for (const child of index.getChildren(receiver)) {
            if (child.symbol && !isVisibleFromNamespace(child.symbol, currentNs)) continue;
            seen.add(child.label);
            if (child.isNamespace) {
              const ns = new vscode.CompletionItem(child.label, vscode.CompletionItemKind.Module);
              ns.detail = `${child.fullName} (namespace)`;
              ns.sortText = `0_${child.label}`;
              items.push(ns);
            } else if (child.symbol) {
              const priority =
                child.symbol.kind === 'fn' || child.symbol.kind === 'variant' || child.symbol.kind === 'field'
                  ? '0'
                  : '1';
              items.push(symbolToItem(child.label, child.symbol, priority));
            }
          }

          const staticMembers = STATIC_TYPE_MEMBERS[receiver];
          if (staticMembers) {
            for (const m of staticMembers) {
              if (seen.has(m.name)) continue;
              seen.add(m.name);
              items.push(methodDocToItem(m, '0'));
            }
          }

          if (items.length > 0) return items;

          const inferredType = inferReceiverType(document, position, receiver, index);
          if (inferredType) {
            const fullTypeSym = index.resolveSymbolBySuffix(inferredType);
            if (fullTypeSym && (fullTypeSym.kind === 'struct' || fullTypeSym.kind === 'enum')) {
              await index.ensureExpanded(fullTypeSym.name);
              for (const child of index.getChildren(fullTypeSym.name)) {
                if (child.symbol && child.symbol.kind === 'field' && !seen.has(child.label)) {
                  seen.add(child.label);
                  items.push(symbolToItem(child.label, child.symbol, '0'));
                }
              }
            }

            const curated = TYPE_METHODS[inferredType] ?? (isNumericType(inferredType) ? NUMERIC_METHODS : undefined);
            if (curated) {
              for (const m of curated) {
                if (seen.has(m.name)) continue;
                seen.add(m.name);
                items.push(methodDocToItem(m, '0'));
              }
            }
            for (const sym of index.findMethodsForType(inferredType)) {
              if (!isVisibleFromNamespace(sym, currentNs)) continue;
              const short = sym.name.split('.').pop() ?? sym.name;
              if (seen.has(short)) continue;
              seen.add(short);
              items.push(symbolToItem(short, sym, '0'));
            }
            if (items.length > 0) return items;
          }

          for (const typeName of ['str', 'Vec', 'Map', 'Option', 'Result']) {
            for (const m of TYPE_METHODS[typeName]) {
              if (seen.has(m.name)) continue;
              seen.add(m.name);
              items.push(methodDocToItem(m, '2'));
            }
          }
          return items;
        }

        // 3. General completions: locals in scope, namespaces, qualified cross-ns symbols, prelude, snippets, keywords
        const items: vscode.CompletionItem[] = [];
        const seen = new Set<string>();

        for (const local of collectLocalsInScope(document, position)) {
          seen.add(local.name);
          const item = new vscode.CompletionItem(local.name, vscode.CompletionItemKind.Variable);
          item.detail = local.detail;
          item.sortText = `0_${local.name}`;
          items.push(item);
        }

        for (const ns of index.getRootNamespaces()) {
          if (seen.has(ns)) continue;
          seen.add(ns);
          const item = new vscode.CompletionItem(ns, vscode.CompletionItemKind.Module);
          item.detail = 'namespace';
          item.sortText = `0_${ns}`;
          items.push(item);
        }

        for (const sym of index.getWorkspaceSymbols()) {
          if (!isVisibleFromNamespace(sym, currentNs)) continue;
          const inCurrentNs = currentNs.length > 0 && sym.name.startsWith(`${currentNs}.`);
          const rest = inCurrentNs ? sym.name.slice(currentNs.length + 1) : '';
          // Only suggest bare short names for symbols directly in the current namespace!
          if (inCurrentNs && !rest.includes('.') && !seen.has(rest)) {
            seen.add(rest);
            items.push(symbolToItem(rest, sym, '1'));
          }
          if (!seen.has(sym.name) && sym.name.includes('.')) {
            seen.add(sym.name);
            items.push(symbolToItem(sym.name, sym, '1'));
          }
        }

        for (const t of PRELUDE_TYPES) {
          if (seen.has(t)) continue;
          seen.add(t);
          const item = new vscode.CompletionItem(t, vscode.CompletionItemKind.TypeParameter);
          item.detail = 'prelude type';
          item.sortText = `2_${t}`;
          items.push(item);
        }

        for (const snip of SNIPPETS) {
          const item = new vscode.CompletionItem(snip.label, vscode.CompletionItemKind.Snippet);
          item.insertText = new vscode.SnippetString(snip.insert);
          item.detail = snip.detail;
          item.sortText = `3_${snip.label}`;
          items.push(item);
        }

        for (const kw of KEYWORDS) {
          if (seen.has(kw)) continue;
          seen.add(kw);
          const item = new vscode.CompletionItem(kw, vscode.CompletionItemKind.Keyword);
          item.sortText = `4_${kw}`;
          items.push(item);
        }

        return items;
      },
    },
    '.',
    '@',
    '$',
  );
}
