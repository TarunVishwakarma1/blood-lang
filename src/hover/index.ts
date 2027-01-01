import * as vscode from 'vscode';
import type { BloodWorkspaceIndex } from '../index/workspaceIndex.js';

/**
 * Complements `blood lsp --stdio`'s native hover without duplicating it:
 * - For `std.*` symbols, service ops, enum variants, and struct fields: full card.
 * - For local workspace symbols: compact metadata badge (`needs`, `fails`, callers) only.
 */
export function registerBloodHover(index: BloodWorkspaceIndex): vscode.Disposable {
  return vscode.languages.registerHoverProvider(
    { scheme: 'file', language: 'blood' },
    {
      provideHover(document, position) {
        const wordRange = document.getWordRangeAtPosition(position, /[a-zA-Z_][a-zA-Z0-9_.]*/);
        if (!wordRange) return undefined;

        const full = document.getText(wordRange);
        const sym = index.getSymbol(full) ?? index.resolveSymbolBySuffix(full);
        if (!sym) return undefined;

        const needsFullCard =
          sym.isStd ||
          sym.kind === 'variant' ||
          sym.kind === 'field';

        const md = new vscode.MarkdownString();
        if (needsFullCard) {
          md.appendCodeblock(sym.sig, 'blood');
          const badges: string[] = [];
          if (sym.needs) badges.push(`**needs** \`{ ${sym.needs} }\``);
          if (sym.fails) badges.push(`**fails** \`{ ${sym.fails} }\``);
          if (badges.length > 0) md.appendMarkdown(`\n${badges.join('  ·  ')}`);
          if (sym.doc) md.appendMarkdown(`\n\n${sym.doc}`);
          return new vscode.Hover(md, wordRange);
        }

        // Compact effect/ownership/caller badge only (avoids duplicating blood lsp's signature popup)
        const badges: string[] = [];
        if (sym.needs) badges.push(`**needs** \`{ ${sym.needs} }\``);
        if (sym.fails) badges.push(`**fails** \`{ ${sym.fails} }\``);
        const ownedParams = sym.params.filter((p) => /\b(?:mut|move|linear)\b/.test(p));
        if (ownedParams.length > 0) {
          badges.push(`**ownership** ${ownedParams.map((p) => `\`${p.trim()}\``).join(', ')}`);
        }
        if (typeof sym.callers === 'number') {
          badges.push(`${sym.callers} caller${sym.callers === 1 ? '' : 's'}`);
        }
        if (badges.length === 0) return undefined;
        md.appendMarkdown(badges.join('  ·  '));
        return new vscode.Hover(md, wordRange);
      },
    },
  );
}
