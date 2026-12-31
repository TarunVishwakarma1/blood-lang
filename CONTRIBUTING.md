# Contributing to Blood Toolkit

Thanks for helping improve **Blood Toolkit** (`TarunVishwakarma.blood-toolkit`)!

## Local Setup

```bash
git clone https://github.com/TarunVishwakarma1/blood-lang.git
cd blood-lang
npm install
npm run verify      # JSON validation + type-check + bundle + unit tests
npm run watch       # rebuild automatically on save
```

Open this folder in VS Code and press **F5** to launch an Extension Development Host.

## Project Layout

- `src/index/` — Live `.blood` scanner, `blood show` parser, workspace/stdlib index, persistent cache, scope-aware token search.
- `src/formatter/` — Prettier-style tokenizer-based formatter (`core.ts` is pure and unit-tested).
- `src/diagnostics/` & `src/codeActions/` — Live/on-save `blood check` / `blood lint` diagnostics and Quick Fixes.
- `src/completions/`, `src/signatureHelp/`, `src/hover/`, `src/inlayHints/`, `src/semanticTokens/` — Editor intelligence.
- `src/effects/` — Effect & failure origin trace + interactive Call-Graph Webview.
- `src/guide/`, `src/views/`, `src/testing/`, `src/profiling/`, `src/packageSupport/`, `src/toolchain/`, `src/debug/` — Blood-specific tooling.
- `src/test/run.ts` — Pure unit tests (`npm test`).

## Before Opening a PR

1. Run `npm run verify` — all JSON checks, TypeScript checks, build, and unit tests must pass.
2. Add unit tests in `src/test/run.ts` for any pure parser/formatter/scope-search changes.
3. Update `CHANGELOG.md` under `## [Unreleased]` for user-visible changes.
