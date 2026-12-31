# Changelog

All notable changes to the **Blood Toolkit** VS Code extension (`TarunVishwakarma.blood-toolkit`) are documented here.

## [Unreleased]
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
