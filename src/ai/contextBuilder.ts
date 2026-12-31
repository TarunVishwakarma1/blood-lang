export interface AiRulesInput {
  packageName: string;
  entry?: string;
  manifestSnippet?: string;
  symbols: Array<{ name: string; sig: string; kind: string }>;
  compilerVersion?: string;
}

export interface DiagnosticFixPromptInput {
  code: string;
  message: string;
  file: string;
  line: number;
  enclosingFn: string;
  guideTopic?: string;
  guideExcerpt?: string;
  calleeSig?: string;
}

export interface ProjectSummaryInput {
  packageName: string;
  compilerVersion?: string;
  manifestText?: string;
  symbols: Array<{ name: string; sig: string }>;
  diagnostics: Array<{ file: string; line: number; severity: string; code?: string; message: string }>;
}

/**
 * Generates accurate, token-efficient Blood instructions for AI coding assistants
 * (`AGENTS.md`, `.github/copilot-instructions.md`, `.cursor/rules/blood.mdc`).
 */
export function buildAiRulesMarkdown(input: AiRulesInput): string {
  const lines: string[] = [
    `# Blood Package Guide for AI Agents (${input.packageName})`,
    '',
    input.compilerVersion ? `Toolchain: \`${input.compilerVersion}\`` : 'Toolchain: Blood CLI (`blood`)',
    '',
    '## Critical Blood Syntax Rules (DO NOT write Rust syntax)',
    '- **Dot paths only** — never `::`. Write `std.sys.Stdio.write_out(...)`, `greeting.greet()`.',
    '- **No imports** — reference symbols by namespace path or bare `@prelude` names (`Vec`, `Option`, `Result`, `Map`, `Set`, `Box`, `Eq`, `Ord`, `Show`).',
    '- **Semicolons omitted** — comments are `//` and `///` only (no `/* */`).',
    '- **`let` is mutable** — never write `let mut`. Params borrow by default unless marked `mut` or `move` (repeat at call sites).',
    '- **Leading-dot enum variants** — write `.Some(x)`, `.None`, `.Ok(v)`, `.Err(e)`, `.NotFound` (never bare `Some(x)` or `Ok(x)`).',
    '- **No `as` casts** — use `.to_u64()`, `.to_i64()`, `.to_f64()`, `.to_u8()`.',
    '- **Strings** — `"$name"` / `"${expr}"`, raw `r#"..."#`, `s.push(t)` (no `+` concat).',
    '- **Effects & errors in signatures** — return type comes **before** `needs` / `fails`: `pub fn f(x: T) -> U needs { std.sys.Stdio } fails { std.sys.IoError }`.',
    '- **`try` only catches `?` or `fail`** — write `try { expr? } catch { std.sys.IoError { .. } => ... }` or `expr ?? fallback`.',
    '- **Manifest (`package.blood`)** — uses `Package { name: "...", deps: [ Dep { name: "http", source: .Blood, caps: [.Fs, .Net] } ] }` (NOT TOML).',
    '',
    '## Workflow Commands',
    '- `blood check --json --all-errors` — typecheck & ownership check',
    '- `blood test` — run tests (`--list`, `--fuzz N`, `--replay TOKEN`)',
    '- `blood lint [--fix]` — soundness, style & dead-code lints',
    '- `blood guide <topic>` — offline compiler docs (`overview`, `std`, `language`, `ownership`, `effects`, `packages`, `traps`)',
    '- `blood show <sym>` — exact definition for any `std` service/struct/enum (e.g. `blood show std.sys.Stdio`)',
    '- `blood pkg search [QUERY]` — search 128 offline first-party packages',
  ];

  if (input.entry) {
    lines.push('', `Default entry: \`${input.entry}\``);
  }

  if (input.manifestSnippet?.trim()) {
    lines.push('', '## Manifest (`package.blood`)', '```blood', input.manifestSnippet.trim(), '```');
  }

  if (input.symbols.length > 0) {
    lines.push('', '## Workspace Symbols');
    for (const s of input.symbols.slice(0, 60)) {
      lines.push(`- \`${s.sig}\``);
    }
    if (input.symbols.length > 60) {
      lines.push(`- *(+${input.symbols.length - 60} more — run \`blood map --sig\`)*`);
    }
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Generates a Cursor `.mdc` rules wrapper around the shared Blood Markdown instructions.
 */
export function buildCursorRulesMdc(markdown: string): string {
  return [
    '---',
    'description: Blood language syntax rules, effects, and package conventions',
    'globs: "**/*.blood"',
    'alwaysApply: false',
    '---',
    '',
    markdown,
  ].join('\n');
}

/**
 * Builds a focused, token-efficient fix prompt for any Blood compiler/lint diagnostic.
 */
export function buildDiagnosticFixPrompt(input: DiagnosticFixPromptInput): string {
  const parts: string[] = [
    `Fix this Blood error in \`${input.file}:${input.line}\`:`,
    '',
    `**Code:** \`${input.code || 'blood_error'}\``,
    `**Message:** ${input.message}`,
    '',
    '### Enclosing Code',
    '```blood',
    input.enclosingFn.trim(),
    '```',
  ];

  if (input.calleeSig?.trim()) {
    parts.push('', '### Callee Signature', '```blood', input.calleeSig.trim(), '```');
  }

  if (input.guideExcerpt?.trim()) {
    const label = input.guideTopic ? `blood guide ${input.guideTopic}` : 'blood guide';
    parts.push('', `### Relevant Docs (\`${label}\`)`, input.guideExcerpt.trim());
  }

  parts.push(
    '',
    'Keep Blood syntax valid (dot paths never `::`, no `let mut`, leading-dot variants `.Some`/`.None`, return type before `needs`/`fails`, `try` only catches `?` or `fail`).',
  );

  return `${parts.join('\n')}\n`;
}

/**
 * Builds a compact workspace snapshot for pasting into any AI assistant.
 */
export function buildProjectSummaryMarkdown(input: ProjectSummaryInput): string {
  const lines: string[] = [
    `# Blood Project Context: ${input.packageName}`,
  ];
  if (input.compilerVersion) lines.push(`Toolchain: \`${input.compilerVersion}\``);

  if (input.manifestText?.trim()) {
    lines.push('', '## `package.blood`', '```blood', input.manifestText.trim(), '```');
  }

  lines.push('', '## Symbols');
  if (input.symbols.length === 0) {
    lines.push('*(No symbols indexed yet)*');
  } else {
    for (const s of input.symbols.slice(0, 80)) {
      lines.push(`- \`${s.sig}\``);
    }
    if (input.symbols.length > 80) {
      lines.push(`- *(+${input.symbols.length - 80} more)*`);
    }
  }

  lines.push('', '## Active Diagnostics');
  if (input.diagnostics.length === 0) {
    lines.push('No active errors or warnings.');
  } else {
    for (const d of input.diagnostics.slice(0, 40)) {
      const code = d.code ? ` [${d.code}]` : '';
      lines.push(`- **${d.severity}** \`${d.file}:${d.line}\`${code}: ${d.message.split(/\r?\n/)[0]}`);
    }
  }

  return `${lines.join('\n')}\n`;
}
