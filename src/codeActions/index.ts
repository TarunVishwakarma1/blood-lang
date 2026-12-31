import * as vscode from 'vscode';

const CODE_TO_GUIDE: Record<string, string> = {
  unhandled_failure: 'effects',
  service_wiring: 'effects',
  effect_kind_mismatch: 'effects',
  invalid_error_type: 'effects',
  extra_struct_field: 'language',
  type_mismatch: 'language',
  unused_needs: 'effects',
};

function findEnclosingFnLine(document: vscode.TextDocument, fromLine: number): number {
  for (let i = fromLine; i >= 0; i--) {
    if (/^\s*(?:pub\s+|priv\s+)?fn\s+/.test(document.lineAt(i).text)) {
      return i;
    }
  }
  return -1;
}

function addClauseItemEdit(
  document: vscode.TextDocument,
  fnLine: number,
  clause: 'needs' | 'fails',
  itemName: string,
): vscode.WorkspaceEdit | undefined {
  if (fnLine < 0) return undefined;
  const line = document.lineAt(fnLine).text;
  const regex = new RegExp(`\\b${clause}\\s*\\{([^}]*)\\}`);
  const match = line.match(regex);
  const edit = new vscode.WorkspaceEdit();

  if (match && match.index !== undefined) {
    const items = match[1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (items.includes(itemName)) return undefined;
    items.push(itemName);
    edit.replace(
      document.uri,
      new vscode.Range(fnLine, match.index, fnLine, match.index + match[0].length),
      `${clause} { ${items.join(', ')} }`,
    );
    return edit;
  }

  const openBrace = line.lastIndexOf('{');
  if (openBrace === -1) return undefined;
  const before = line.slice(0, openBrace).trimEnd();
  edit.replace(
    document.uri,
    new vscode.Range(fnLine, before.length, fnLine, openBrace),
    ` ${clause} { ${itemName} } `,
  );
  return edit;
}

function findCallEnd(line: string, startCol: number): number {
  let i = Math.max(0, startCol);
  let depth = 0;
  let seenParen = false;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '(') { depth++; seenParen = true; }
    else if (ch === ')') {
      depth--;
      if (seenParen && depth === 0) return i + 1;
    } else if (depth === 0 && seenParen) {
      return i;
    }
    i++;
  }
  return -1;
}

/**
 * Provides verified Blood 0.0.28 Quick Fixes:
 * - `unhandled_failure`: add `?`, wrap in `try { expr? } catch { E { .. } => {} }`, `?? ()`, add to `fails { ... }`
 * - `service_wiring`: add service to enclosing `fn`'s `needs { ... }`, or wrap in `provide { S } { ... }`
 * - `extra_struct_field`: remove unknown field entry from struct literal
 * - `unused_needs`: remove unused entry from `needs { ... }`
 * - `blood lint` findings: run `blood lint --fix`
 * - One-click `Open Blood Guide: <topic>` for mapped diagnostic codes
 */
export function registerBloodCodeActions(): vscode.Disposable {
  return vscode.languages.registerCodeActionsProvider(
    { scheme: 'file', language: 'blood' },
    {
      provideCodeActions(document, _range, context) {
        const actions: vscode.CodeAction[] = [];

        for (const diag of context.diagnostics) {
          const code = typeof diag.code === 'string' ? diag.code : '';
          const msg = diag.message;

          if (code === 'unhandled_failure') {
            const lineText = document.lineAt(diag.range.start.line).text;
            const callEnd = findCallEnd(lineText, diag.range.start.character);
            const errorMatch = msg.match(/\braises\s+`?([a-zA-Z_][a-zA-Z0-9_.]*)`?/);
            const errorType = errorMatch ? errorMatch[1] : 'std.sys.IoError';

            if (callEnd !== -1 && lineText[callEnd] !== '?') {
              const addQ = new vscode.CodeAction(
                'Add `?` to propagate or catch failure',
                vscode.CodeActionKind.QuickFix,
              );
              addQ.diagnostics = [diag];
              addQ.isPreferred = true;
              const qEdit = new vscode.WorkspaceEdit();
              qEdit.insert(document.uri, new vscode.Position(diag.range.start.line, callEnd), '?');
              addQ.edit = qEdit;
              actions.push(addQ);

              const expr = lineText.slice(diag.range.start.character, callEnd).trim();
              const indent = lineText.match(/^\s*/)?.[0] ?? '';
              const wrapTry = new vscode.CodeAction(
                `Wrap in \`try { ... } catch { ${errorType} { .. } => ... }\``,
                vscode.CodeActionKind.QuickFix,
              );
              wrapTry.diagnostics = [diag];
              const tryEdit = new vscode.WorkspaceEdit();
              tryEdit.replace(
                document.uri,
                new vscode.Range(diag.range.start.line, diag.range.start.character, diag.range.start.line, callEnd),
                `try {\n${indent}    ${expr}?\n${indent}} catch {\n${indent}    ${errorType} { .. } => {}\n${indent}}`,
              );
              wrapTry.edit = tryEdit;
              actions.push(wrapTry);

              const addFallback = new vscode.CodeAction(
                'Handle failure with `?? ()`',
                vscode.CodeActionKind.QuickFix,
              );
              addFallback.diagnostics = [diag];
              const fbEdit = new vscode.WorkspaceEdit();
              fbEdit.insert(document.uri, new vscode.Position(diag.range.start.line, callEnd), ' ?? ()');
              addFallback.edit = fbEdit;
              actions.push(addFallback);
            }

            const fnLine = findEnclosingFnLine(document, diag.range.start.line);
            const failsEdit = addClauseItemEdit(document, fnLine, 'fails', errorType);
            if (failsEdit) {
              const addFails = new vscode.CodeAction(
                `Add \`${errorType}\` to enclosing \`fails { ... }\``,
                vscode.CodeActionKind.QuickFix,
              );
              addFails.diagnostics = [diag];
              addFails.edit = failsEdit;
              actions.push(addFails);
            }
          }

          // Exact Blood 0.0.28 code for missing `needs { Service }`
          if (code === 'service_wiring' || code.includes('need') || code.includes('cap')) {
            const svcMatch = msg.match(/\bneeds\s+`?([a-zA-Z_][a-zA-Z0-9_.]*)`?/);
            if (svcMatch) {
              const svc = svcMatch[1];
              const fnLine = findEnclosingFnLine(document, diag.range.start.line);
              const needsEdit = addClauseItemEdit(document, fnLine, 'needs', svc);
              if (needsEdit) {
                const addNeeds = new vscode.CodeAction(
                  `Add \`${svc}\` to enclosing \`needs { ... }\``,
                  vscode.CodeActionKind.QuickFix,
                );
                addNeeds.diagnostics = [diag];
                addNeeds.isPreferred = true;
                addNeeds.edit = needsEdit;
                actions.push(addNeeds);
              }

              const lineText = document.lineAt(diag.range.start.line).text;
              const callEnd = findCallEnd(lineText, diag.range.start.character);
              if (callEnd !== -1) {
                const expr = lineText.slice(diag.range.start.character, callEnd).trim();
                const wrapProvide = new vscode.CodeAction(
                  `Wrap in \`provide { ${svc} } { ... }\``,
                  vscode.CodeActionKind.QuickFix,
                );
                wrapProvide.diagnostics = [diag];
                const pEdit = new vscode.WorkspaceEdit();
                pEdit.replace(
                  document.uri,
                  new vscode.Range(diag.range.start.line, diag.range.start.character, diag.range.start.line, callEnd),
                  `provide { ${svc} } { ${expr} }`,
                );
                wrapProvide.edit = pEdit;
                actions.push(wrapProvide);
              }
            }
          }

          // Exact Blood 0.0.28 code `extra_struct_field: <field>`
          if (code === 'extra_struct_field') {
            const fieldName = msg.trim().split(/\s+/)[0];
            if (fieldName && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(fieldName)) {
              const lineText = document.lineAt(diag.range.start.line).text;
              const fMatch = lineText.match(new RegExp(`${fieldName}\\s*:\\s*[^,}\\n]+,?\\s*`));
              if (fMatch && fMatch.index !== undefined) {
                const removeField = new vscode.CodeAction(
                  `Remove unknown field \`${fieldName}\``,
                  vscode.CodeActionKind.QuickFix,
                );
                removeField.diagnostics = [diag];
                removeField.isPreferred = true;
                const fEdit = new vscode.WorkspaceEdit();
                fEdit.delete(
                  document.uri,
                  new vscode.Range(diag.range.start.line, fMatch.index, diag.range.start.line, fMatch.index + fMatch[0].length),
                );
                removeField.edit = fEdit;
                actions.push(removeField);
              }
            }
          }

          if (code === 'unused_needs') {
            const match = msg.match(/`needs\s*\{\s*([^}]+?)\s*\}`/);
            if (match) {
              const unused = match[1].trim();
              const lineText = document.lineAt(diag.range.start.line).text;
              const needsMatch = lineText.match(/\bneeds\s*\{([^}]*)\}/);
              if (needsMatch && needsMatch.index !== undefined) {
                const items = needsMatch[1]
                  .split(',')
                  .map((s) => s.trim())
                  .filter((s) => s.length > 0 && s !== unused);

                const fix = new vscode.CodeAction(
                  `Remove unused \`${unused}\` from needs`,
                  vscode.CodeActionKind.QuickFix,
                );
                fix.diagnostics = [diag];
                fix.isPreferred = true;
                const edit = new vscode.WorkspaceEdit();
                if (items.length === 0) {
                  const start = Math.max(0, needsMatch.index - (lineText[needsMatch.index - 1] === ' ' ? 1 : 0));
                  edit.delete(document.uri, new vscode.Range(diag.range.start.line, start, diag.range.start.line, needsMatch.index + needsMatch[0].length));
                } else {
                  edit.replace(
                    document.uri,
                    new vscode.Range(diag.range.start.line, needsMatch.index, diag.range.start.line, needsMatch.index + needsMatch[0].length),
                    `needs { ${items.join(', ')} }`,
                  );
                }
                fix.edit = edit;
                actions.push(fix);
              }
            }
          }

          if (code === 'unreachable_code') {
            const removeDead = new vscode.CodeAction(
              'Remove unreachable code',
              vscode.CodeActionKind.QuickFix,
            );
            removeDead.diagnostics = [diag];
            removeDead.isPreferred = true;
            const dEdit = new vscode.WorkspaceEdit();
            const endLine = Math.min(document.lineCount - 1, diag.range.end.line);
            const deleteRange = endLine + 1 < document.lineCount
              ? new vscode.Range(diag.range.start.line, 0, endLine + 1, 0)
              : new vscode.Range(diag.range.start.line, 0, endLine, document.lineAt(endLine).text.length);
            dEdit.delete(document.uri, deleteRange);
            removeDead.edit = dEdit;
            actions.push(removeDead);
          }

          if (diag.source === 'blood lint') {
            const lintFix = new vscode.CodeAction(
              'Run Blood: Lint and Fix Package',
              vscode.CodeActionKind.QuickFix,
            );
            lintFix.command = { command: 'blood.lintFix', title: 'Blood: Lint and Fix Package' };
            lintFix.diagnostics = [diag];
            actions.push(lintFix);
          }

          // One-click Blood guide viewer link for known diagnostic codes
          const guideTopic = CODE_TO_GUIDE[code];
          if (guideTopic) {
            const guideAction = new vscode.CodeAction(
              `Open Blood Guide: ${guideTopic}`,
              vscode.CodeActionKind.QuickFix,
            );
            guideAction.command = {
              command: 'blood.openGuide',
              title: `Open Blood Guide: ${guideTopic}`,
              arguments: [guideTopic],
            };
            guideAction.diagnostics = [diag];
            actions.push(guideAction);
          }
        }

        return actions;
      },
    },
    { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] },
  );
}
