# Changelog

All notable changes to the **Blood Toolkit** VS Code extension (`TarunVishwakarma.blood-toolkit`) are documented here.

## [0.8.0] - 2027-01-01
### Added
- **Native Blood Notebooks (`.bbook`)** — execute Blood cells inline (text, SVG, HTML outputs), mix Markdown cells, and export to `.blood` or Markdown (`Blood: New Notebook (.bbook)`, `Blood: Export Notebook to .blood`, `Blood: Export Notebook to Markdown`).
- **Native zero-latency Blood snippets** (`snippets/blood.json`) — 19 everyday templates (`main`, `fne`, `service`, `layer`, `provide`, `try`, `match`, `loop`, `letelse`, `failio`, …).
- **`untyped_literal` Quick Fix** — one-click `: u64` / `: i64` / `: f64` / `: f32` type annotation on ambiguous numeric literals.
- **At-a-Glance feature matrix** in `README.md`.
- **Simulation Seed-Sweep & Trace** — `Blood: Run Tests with Simulation Seeds` (`blood test --seeds N`) and `Blood: Trace Test` (`blood test --trace`).
- **Ownership badges in Hover** — surfaces `mut`, `move`, and `linear` parameter ownership info alongside `needs`, `fails`, and caller counts.

### Performance & CI
- Skipped redundant edit handlers on metadata-only events (`contentChanges.length === 0`) and deferred Test Explorer / Hotspots discovery until a `.blood` file is actually opened.
- Split `verify-macos` in `.github/workflows/ci.yml` so slow macOS runner queues never block `package-preview` artifacts (`timeout-minutes: 10` on Ubuntu/Windows, `15` on macOS).
- Updated Marketplace description & keywords to highlight notebooks, fuzz/simulation, ownership hints, MCP server, and AI tools.

## [0.7.0] - 2027-01-01
### Added
- **Zero-dependency Blood MCP Server** (`dist/mcp-server.js`) exposing `blood_check`, `blood_lint`, `blood_test`, `blood_guide`, `blood_map`, `blood_show`, and `blood_pkg_search` over stdio JSON-RPC 2.0 (auto-registered via `mcpServerDefinitionProviders` + **Blood: Copy MCP Server Config**).
- **AI Instructions Generator** (`Blood: Generate AI Instructions`) — generates tailored `AGENTS.md`, `.github/copilot-instructions.md`, and `.cursor/rules/blood.mdc` grounded in real Blood syntax laws and your workspace symbols.
- **Copy AI Fix Prompt Quick Fix** — one-click action on every diagnostic bundling error code, enclosing function, callee signature, and relevant `blood guide` excerpt.
- **Copy Project Summary for AI** (`Blood: Copy Project Summary for AI`) — copies a compact workspace + diagnostics snapshot.
- **VS Code Copilot Native Integrations** — runtime-guarded `languageModelTools` (`blood_check`, `blood_guide`, `blood_show`, `blood_test`) and `@blood` Chat Participant (`/check`, `/guide`, `/show`).

## [0.6.0] - 2026-12-31
### Added
- **Exhaustive `match` & `struct` Auto-Fill** — one-click refactor actions to fill missing enum variants (unit, tuple, and struct variants) and missing struct literal fields.
- **Inline Error Lens** (`blood.errorLens.enabled`) — renders short error, warning, and unreachable-code messages directly at the end of offending lines.
- **Blood Fuzz & Replay Runner** — added a **Fuzz Blood Tests** profile (`blood test --fuzz`) in the Testing sidebar plus **Blood: Replay Failing Test Token** (`blood test --replay`).
- **Visual Package Catalog Webview** (`Blood: Browse Package Catalog`) — searchable UI over all 128 offline first-party Blood packages with **Preview (`--dry-run`)** and one-click **Add**.
- **Recursive Effect & Failure Call-Graph v2** — multi-hop cross-file call graph with **click-to-jump** to any node's source file and line.
- **Run Current File & Project Scaffolding Wizard** — `Blood: Run Current File` for standalone `.blood` scripts and `Blood: New Project / Library / Workspace` (`blood new`).
- **Rewrite Assistant** (`Blood: Preview / Apply Rewrite Pass`) — pick any `blood rewrite --list` pass, preview output, and apply with confirmation.

## [0.5.1] - 2026-12-31
### Added
- **Full `package.blood` & `workspace.blood` manifest support** — dedicated `blood-manifest.tmLanguage.json` grammar, all 14 `Package` / 4 `Workspace` fields, `Dep`/`Grant`/`Batch`/`Windows` constructors, `.Blood`/`.Path`/`.Git` & capability dot completions, offline catalog search (`blood pkg search`), inline diagnostics, hover docs, accurate `Dep` CodeLens, and `formatOnSave`.
- **Live unreachable-code & always-failing analyzer** — dims and warns on dead code after unconditional `fail`, `return`, `break`, `continue`, or calls to always-failing functions (`greeting.farewell()?`), with instant cross-file updates and a **Remove unreachable code** Quick Fix.
- **Lazy range-based semantic tokens** — switched to `registerDocumentRangeSemanticTokensProvider` so files of any size highlight smoothly for the visible viewport only.
- **Windows CI coverage** — added `windows-latest` to `.github/workflows/ci.yml` plus a CRLF regression test.

### Fixed
- **Outline & Hotspots sidebar** — updated parser to match `blood map --hotspots --smells --json` grouped metric buckets (`Most Called`, `Highest Complexity`, `Largest Functions`, `One-Caller Wrappers`, `High Wrapper Ratio`, `No Production Callers`) with click-to-jump to function lines.
- **Windows compatibility** — drive-letter colons in `workspace_refused` / `blood check` diagnostics, case-insensitive path comparisons, `.exe` suffix for debug builds, and CRLF line splits across parsers.

### Performance
- Eliminated per-keystroke disk scans with per-file caching in `workspaceIndex.ts` and `unreachableDiagnostics.ts`.
- Memoized merged workspace symbol maps & suffix lookups (`O(1)`).
- Reused persistent temp mirrors for live diagnostics, added `AbortSignal` cancellation for stale `blood` processes, skipped `blood lint` mid-typing, and made extension activation non-blocking.

## [0.5.0] - 2026-12-31
### Added
- **Marketplace branding & Getting Started Walkthrough** (`galleryBanner`, `keywords`, interactive 5-step walkthrough).
- **Distinct manifest icons** for `package.blood` and `workspace.blood` (`blood-manifest` language ID).
- **Dependi-style `package.blood` hints** — dependency CodeLens/hover (`blood pkg info --json`), offline catalog completions (`blood pkg search --json`), and one-click `↑ Update`.
- **Interactive Effect & Failure Call-Graph Webview** (`Blood: Open Effect & Failure Call-Graph`).
- **Profiling & Benchmarking commands** (`Blood: Profile Package`, `Blood: Run Benchmarks` with inline timing decorations).
- **Toolchain Update Assistant** (`Blood: Check for Toolchain Updates` via `blood update --check`).
- **Repo polish** — GitHub issue templates, `CONTRIBUTING.md`, `.github/dependabot.yml`, and self-contained integration test script (`npm run test:integration`).

## [0.4.0] - 2026-12-30
### Added
- **Scope- & namespace-aware Rename and Find All References** separating local bindings from `namespace.fn` symbols across files.
- **Persistent `std` index cache** stored in `globalStorageUri` and keyed by `blood -V` for fast startup.
- **Built-in `blood guide` Webview viewer** (`Blood: Open Guide`) with one-click links from diagnostic Quick Fixes.
- **Effect & Failure Origin Trace** (`Blood: Trace Effects & Failures`) highlighting exact calls introducing `needs` or `fails`.
- **Outline & Hotspots sidebar view** powered by `blood map --outline --hotspots --smells --json`.
- **Verified Blood `0.0.28` Quick Fixes** for `unhandled_failure`, `service_wiring`, `extra_struct_field`, and `unused_needs`.
- **Live diagnostics on unsaved buffers** (`blood.diagnostics.live`, `--all-errors`).
- **Ownership tooltips** (`Copy` vs affine) on inferred `let` inlay hints.
- **Formatter line wrapping** for long parameter lists, struct literals, and chained method calls.
- MIT `LICENSE`, packaged `.vsix`, and expanded unit tests (`9/9`).

## [0.3.0] - 2026-12-30
### Added
- Inlay Hints (types, call-site parameter names, inline `needs` / `fails` badges).
- Semantic Tokens, Native Test Explorer, References/Rename, Debug command (`blood build --dev --symbols`), and `package.blood` / `workspace.blood` support.
- Scoped namespace & `priv` filtering, `"$var"` string interpolation completions, non-duplicating hover, and full-token diagnostic spans.
- PNG extension icon and unit test suite.

## [0.2.0] - 2026-12-30
### Added
- `.blood` file icons (`blood-dark.svg` / `blood-light.svg`).
- Tokenizer-based auto-formatter with `formatOnSave`.
- Live `blood check` / `blood lint` diagnostics, Quick Fixes, CodeLens, Signature Help, and enriched Hover.
- Instant local `.blood` scanner and full `std` service op expansion (`blood show --json` across all 53 services).

## [0.1.0] - 2026-12-30
### Added
- Initial extension scaffold with `blood lsp --stdio` client, TextMate grammar, language config, and CLI commands.
