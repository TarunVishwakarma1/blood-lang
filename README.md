<div align="center">

<img src="icons/blood.png" alt="Blood Toolkit Logo" width="96" height="96" />

# Blood Toolkit

**Rich language support for the [Blood](https://blood-lang.org) programming language in Visual Studio Code.**

LSP integration, Prettier-style auto-formatting, live diagnostics, Blood-aware Quick Fixes, inlay hints, Test Explorer, scope-aware rename/references, and an in-editor `blood guide` viewer.

[![VS Code Marketplace](https://img.shields.io/visual-studio-marketplace/v/TarunVishwakarma.blood-toolkit?label=VS%20Code%20Marketplace&color=e11d38)](https://marketplace.visualstudio.com/items?itemName=TarunVishwakarma.blood-toolkit)
[![Open VSX](https://img.shields.io/open-vsx/v/TarunVishwakarma/blood-toolkit?label=Open%20VSX&color=b91c2c)](https://open-vsx.org/extension/TarunVishwakarma/blood-toolkit)
[![Installs](https://img.shields.io/visual-studio-marketplace/i/TarunVishwakarma.blood-toolkit?color=7f1d1d)](https://marketplace.visualstudio.com/items?itemName=TarunVishwakarma.blood-toolkit)
[![CI](https://github.com/TarunVishwakarma1/blood-lang/actions/workflows/ci.yml/badge.svg)](https://github.com/TarunVishwakarma1/blood-lang/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Features](#features) · [Quick Start](#quick-start) · [Commands](#commands) · [Configuration](#configuration) · [Troubleshooting](#troubleshooting) · [Contributing](#contributing)

</div>

---

## Features

### Editing, Navigation & Completions
- **Native Blood LSP** — Connects to `blood lsp --stdio` for hover docs, go-to-definition, document/workspace symbols, and folding ranges, with live error/warning counts in the status bar.
- **Full stdlib & service completions** — Indexes your workspace live (including unsaved editors) plus all `std.*` symbols, **53 standard services** (382 ops including `std.sys.Stdio.write_out`, `std.sys.Fs.read_text`, `std.sys.Clock.now`), and lazily expands `enum` variants and `struct` fields on demand via `blood show`.
- **Method & type-aware suggestions** — Dot completions for `str`, `Vec`, `Map`, `Set`, `Bytes`, `Option`, `Result`, numbers, and your own `Type.method` functions, with qualified cross-namespace insertion (`hey` → `hey.hellow()`), `priv` visibility filtering, and `"$var"` string interpolation completions.
- **Signature help & non-duplicating hover** — Parameter info, return types, `needs`, `fails`, and caller counts without repeating `blood lsp`'s native hover.
- **Semantic highlighting & `.blood` icons** — Distinct coloring for namespaces, structs, enums, services/traits, `std` symbols, and `mut` bindings, plus Blood droplet icons alongside any file icon theme.

### Auto-Formatting
- **Prettier-style formatter** with `formatOnSave` enabled by default for `[blood]` and **Format Selection** support.
- Normalizes spacing around `needs { ... } fails { ... }`, operators (`->`, `=>`, `??`, `..`), generics, unary vs binary `-`, comments, and raw strings (`r#"..."#`).
- Wraps long parameter lists, struct literals, and chained method calls past `blood.format.printWidth`.

### Diagnostics & Blood-Aware Quick Fixes
- **Live & full-span diagnostics** — Runs `blood check --json --all-errors` and `blood lint --json`, highlighting full tokens/expressions. Mirrors unsaved `.blood` buffers into a temporary copy so you get feedback while typing (toggleable via `blood.diagnostics.live`).
- **One-click Quick Fixes** tailored to Blood `0.0.28`:
  - `unhandled_failure`: add `?`, wrap in `try { expr? } catch { E { .. } => {} }`, append `?? ()`, or add the error to `fails { ... }`.
  - `service_wiring`: add the missing service to `needs { ... }`, or wrap the call in `provide { Service } { ... }`.
  - `extra_struct_field`: remove the unknown field from a struct literal.
  - `unused_needs`: remove the unused service from `needs { ... }`.
  - Lint findings: run `blood lint --fix`.
  - Jump straight to the relevant doc with **Open Blood Guide: `<topic>`**.

### Blood-Specific Superpowers
- **Inlay Hints** — Shows inferred `let` types (with **Copy** vs **affine** ownership tooltips), call-site parameter names, and inline effect badges like `[needs Stdio · fails IoError]`.
  ```blood
  let msg = greeting.greet()            // : str
  std.sys.Stdio.write_out(msg)?         // [needs Stdio · fails IoError]
  ```
- **Built-in `blood guide` viewer** — Run **Blood: Open Guide** (or click a Quick Fix link) to browse offline compiler docs (`effects`, `ownership`, `std`, `traps`, etc.) in a side pane.
- **Effect & Failure Origin Trace & Call-Graph** — Run **Blood: Trace Effects & Failures** for a line-by-line summary or **Blood: Open Effect & Failure Call-Graph** for a visual flow view of `needs` services and `fails` errors.
- **Outline & Hotspots sidebar** — Dedicated **Blood** activity bar view powered by `blood map --outline --hotspots --smells`, showing cyclomatic complexity (`cc`), callers/callees, and code smells with click-to-jump.
- **Profiling, Benchmarks & Toolchain Updates** — Run `blood profile`, `blood bench` (with inline `⏱` timing decorations), and on-demand `blood update --check` with one-click upgrade guide links.
- **Getting Started Walkthrough** — Interactive 5-step onboarding checklist right inside VS Code after install.

### AI & Agentic Coding Support
- **Built-in Blood MCP Server (`dist/mcp-server.js`)** — Zero-dependency stdio MCP server exposing `blood_check`, `blood_lint`, `blood_test`, `blood_guide`, `blood_map`, `blood_show`, and `blood_pkg_search` so Antigravity, Cursor, Claude Code, Codex, and VS Code Copilot get hallucination-free Blood compiler truth.
- **AI Rules Generator** — Generate accurate `AGENTS.md`, `.github/copilot-instructions.md`, and `.cursor/rules/blood.mdc` grounded in your workspace and real Blood syntax rules (so agents don't hallucinate Rust syntax).
- **One-click Fix Prompts & Project Context** — **Copy AI Fix Prompt** right in the Quick Fix menu on any diagnostic, plus **Blood: Copy Project Summary for AI**.
- **VS Code Copilot Native Support** — `languageModelTools` (`blood_check`, `blood_guide`, `blood_show`, `blood_test`) and **`@blood`** chat participant (`/check`, `/guide`, `/show`).

### Interactive Blood Notebooks (`.bbook`)
- Create and run Jupyter-style **`.bbook`** notebooks directly inside VS Code with inline text, SVG, and HTML outputs plus Markdown cells.
- Export notebooks directly to `.blood` or Markdown via **Blood: Export Notebook to .blood** / **Export Notebook to Markdown**.

### Zero-Latency Built-in Snippets
- Type `main`, `fn`, `pubfn`, `fne`, `test`, `struct`, `enum`, `service`, `layer`, `provide`, `try`, `match`, `for`, `formut`, `loop`, `letelse`, `failio`, `println`, or `eprintln` for instant native Blood templates.

### At a Glance
| Capability | Included |
| --- | --- |
| Native `blood lsp --stdio` + live `check`/`lint` diagnostics | ✅ |
| Prettier-style formatter (`formatOnSave`, range, wrapping) | ✅ |
| Unreachable-code & always-failing call dimming | ✅ |
| Exhaustive `match` & `struct` auto-fill + `untyped_literal` Quick Fixes | ✅ |
| Inline Error Lens & ownership / effect inlay hints | ✅ |
| Scope-aware Rename & References | ✅ |
| Test Explorer + **Fuzz**, **Simulation Seeds**, **Trace**, **Replay** | ✅ |
| Interactive **`.bbook` Notebooks** (text / SVG / HTML) | ✅ |
| Recursive **Effect & Failure Call-Graph** with click-to-jump | ✅ |
| **128-package Catalog Webview** & full `package.blood` support | ✅ |
| **Built-in MCP Server**, **AI Rules Generator**, **Copilot tools**, **`@blood` chat** | ✅ |
| **macOS, Linux & Windows** support + CI on all 3 OSes | ✅ |

### Testing, Refactoring & Debugging
- **Native Test Explorer** — Run all tests, a single file, or an individual `test "..."` block from the VS Code Testing sidebar with inline pass/fail/skip status and failure output (`blood test --list --json` / `blood test --json`).
- **Inline CodeLens** — `▶ Run Test` above every `test "..."` block, `▶ Run` above `main()`, and caller counts above functions.
- **Scope- & namespace-aware Rename & References** — Press **F2** to rename or **Shift+F12** to find references; safely separates local bindings (`let`, `for`, params) from `namespace.fn` symbols across files while ignoring comments and strings.
- **Debugging** — **Blood: Build & Debug Binary** compiles with `blood build --dev --symbols` and launches [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) or `cppdbg` (or copies the `lldb` command if neither is installed).
- **`package.blood` & `workspace.blood` support** — Distinct manifest icons, catalog completions (`blood pkg search`), Dependi-style dependency CodeLens/hover (`blood pkg info`), and `blood pkg add` / `update` / `info` commands.

### Fast Startup
- Caches the indexed `std.*` symbols (including expanded services) in VS Code's global storage, keyed by `blood -V`. Automatically refreshes when you upgrade Blood.

---

## Quick Start

### Requirements
- **Visual Studio Code** `1.95.0` or later (also works in VSCodium, Cursor, Windsurf, and Antigravity).
- **[Blood CLI](https://blood-lang.org)** installed (`PATH` or `~/.blood/bin/blood`).
- *(Optional)* [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) for native breakpoint debugging.

### Installation
- **VS Code Marketplace**: Search for **`Blood Toolkit`** (`TarunVishwakarma.blood-toolkit`) in Extensions (`Cmd+Shift+X` / `Ctrl+Shift+X`), or run:
  ```bash
  code --install-extension TarunVishwakarma.blood-toolkit
  ```
- **From a `.vsix` file**: Download the latest `.vsix` from [GitHub Releases](https://github.com/TarunVishwakarma1/blood-lang/releases), then run **Extensions → `…` → Install from VSIX…**.
- **Open VSX** *(VSCodium, Cursor, Windsurf, Antigravity)*: [Blood Toolkit on Open VSX](https://open-vsx.org/extension/TarunVishwakarma/blood-toolkit), or run:
  ```bash
  codium --install-extension TarunVishwakarma.blood-toolkit
  ```

### First Steps
1. Open a folder containing `package.blood` or `workspace.blood` (and any `.blood` file).
2. Check the bottom-left status bar for **`$(check) Blood`** — confirming `blood lsp --stdio` is active.
3. Open **Output → Blood** if you want to inspect LSP startup logs, stdlib cache timing, or CLI output.
4. Try typing `std.sys.Stdio.`, pressing `Cmd+S` to auto-format, or clicking **`▶ Run Test`** above a `test` block.

---

## Commands

Open the Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`) and type **`Blood:`**:

| Command | Description |
| --- | --- |
| `Blood: Check Package` | Run `blood check` on the current package |
| `Blood: Run Tests` | Run `blood test` across the package |
| `Blood: Run Single Test` | Run a specific test (`--exact -k`) |
| `Blood: Run Entry` | Build and run the package entry point (`blood run`) |
| `Blood: Run Current File` | Run the active standalone `.blood` file directly |
| `Blood: New Project / Library / Workspace` | Interactive wizard wrapping `blood new` |
| `Blood: Replay Failing Test Token` | Replay a failing fuzz/test seed (`blood test --replay`) |
| `Blood: Run Tests with Simulation Seeds` | Run deterministic simulation seed sweeps (`blood test --seeds N`) |
| `Blood: Trace Test` | Trace a test or replay token (`blood test --trace`) |
| `Blood: New Notebook (.bbook)` | Create a new interactive Blood notebook |
| `Blood: Export Notebook to .blood` | Export the active `.bbook` notebook to a `.blood` file |
| `Blood: Export Notebook to Markdown` | Export the active `.bbook` notebook to Markdown |
| `Blood: Build & Debug Binary` | Build with `blood build --dev --symbols` and launch debugger |
| `Blood: Lint Package` | Run `blood lint` |
| `Blood: Lint and Fix Package` | Run `blood lint --fix` and refresh diagnostics |
| `Blood: Open Guide` | Open an offline `blood guide` topic in a side pane |
| `Blood: Trace Effects & Failures` | List calls in the current function introducing `needs` or `fails` |
| `Blood: Open Effect & Failure Call-Graph` | Open a visual call-graph showing `needs` / `fails` propagation |
| `Blood: Profile Package` | Run `blood profile --json` |
| `Blood: Run Benchmarks` | Run `blood bench --json` and show inline `⏱` timing decorations |
| `Blood: Clear Benchmark Decorations` | Remove inline benchmark timing decorations |
| `Blood: Check for Toolchain Updates` | Check `blood update --check` and link to the upgrade guide |
| `Blood: Preview / Apply Rewrite Pass` | Preview and apply any `blood rewrite --list` migration pass |
| `Blood: Browse Package Catalog` | Open searchable UI over Blood's offline first-party packages |
| `Blood: Generate AI Instructions` | Generate `AGENTS.md`, Copilot, and/or Cursor rules for your package |
| `Blood: Copy Project Summary for AI` | Copy a compact project + diagnostics snapshot to clipboard |
| `Blood: Copy Fix Prompt for AI` | Copy a focused diagnostic + `blood guide` fix prompt |
| `Blood: Copy MCP Server Config` | Copy ready-to-paste `mcp.json` for external AI agents |
| `Blood: Refresh Workspace Index` | Re-scan workspace symbols and refresh diagnostics |
| `Blood: Refresh Hotspots` | Reload the **Outline & Hotspots** sidebar view |
| `Blood: Restart Language Server` | Restart `blood lsp --stdio` |
| `Blood: Add Dependency` | Run `blood pkg add <pkg>` |
| `Blood: Update Dependencies` | Run `blood pkg update` |
| `Blood: Package Info` | Run `blood pkg info [pkg]` |

---

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `blood.executablePath` | `""` | Path to the `blood` CLI binary. Empty auto-detects `PATH`, then `~/.blood/bin/blood`. |
| `blood.lsp.enabled` | `true` | Enable the built-in `blood lsp --stdio` language server. |
| `blood.lsp.trace` | `"off"` | Trace LSP traffic (`"off"`, `"messages"`, or `"verbose"`). |
| `blood.format.enabled` | `true` | Enable the built-in Blood document formatter. |
| `blood.format.tabSize` | `4` | Spaces per indentation level when formatting. |
| `blood.format.printWidth` | `100` | Target line width for wrapping long parameter lists, struct literals, and chains. |
| `blood.diagnostics.enabled` | `true` | Run `blood check --json --all-errors` and `blood lint --json` for inline diagnostics. |
| `blood.diagnostics.live` | `true` | Mirror unsaved `.blood` buffers into a temp copy for diagnostics while typing. |
| `blood.codelens.enabled` | `true` | Show `Run Test`, `Run`, and caller-count CodeLenses. |
| `blood.inlayHints.enabled` | `true` | Master toggle for Blood inlay hints. |
| `blood.inlayHints.types` | `true` | Show inferred types on `let` bindings with ownership tooltips. |
| `blood.inlayHints.parameters` | `true` | Show parameter name hints at call sites. |
| `blood.inlayHints.effects` | `true` | Show inline `[needs … · fails …]` badges on effectful or fallible calls. |
| `blood.update.checkOnStartup` | `false` | Check for Blood CLI updates on startup via `blood update --check`. |
| `blood.errorLens.enabled` | `true` | Show short inline error/warning/unreachable messages at end of line. |
| `blood.test.fuzzTrials` | `100` | Default fuzz trials for the **Fuzz Blood Tests** profile. |

Default `[blood]` editor settings configured automatically: `tabSize: 4`, `insertSpaces: true`, `defaultFormatter: "TarunVishwakarma.blood-toolkit"`, `formatOnSave: true`.

---

## Troubleshooting

- **`blood` CLI not found**: Install Blood so it's in `PATH` or `~/.blood/bin/blood`, or set `"blood.executablePath"` explicitly (e.g. `"/Users/you/.blood/bin/blood"`).
- **No diagnostics or stale results**: Open **Output → Blood** to inspect logs, run **Blood: Refresh Workspace Index**, or make sure your workspace contains `package.blood` / `workspace.blood`.
- **Formatter isn't running on save**: Confirm `[blood].editor.defaultFormatter` is set to `"TarunVishwakarma.blood-toolkit"` and `"blood.format.enabled"` is `true`.
- **Live diagnostics feel slow on huge repos**: Set `"blood.diagnostics.live": false` so `blood check` / `blood lint` run only on save.
- **Debugging prompts for an extension**: Install [CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb) (or C/C++ tools), or click **Copy lldb command** to debug directly in your terminal.
- **Found a bug?** Open an issue on [GitHub Issues](https://github.com/TarunVishwakarma1/blood-lang/issues) with the relevant lines from **Output → Blood**.

---

## Contributing

Contributions, bug reports, and feature ideas are welcome!

```bash
git clone https://github.com/TarunVishwakarma1/blood-lang.git
cd blood-lang
npm install
npm run verify      # validate JSON + type-check + bundle + unit tests
npm run watch       # rebuild on save
```

Press **F5** in VS Code to launch an Extension Development Host with your changes.

### CI/CD & Releases
- **CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs `validate`, `check-types`, `test`, and `package` on Ubuntu, Windows, and macOS for every push/PR to `main`, uploading a preview `.vsix` artifact.
- **Release** ([`.github/workflows/release.yml`](.github/workflows/release.yml)) runs on `v*` tags (or manual `workflow_dispatch` with `dry_run`), validates the tag matches `package.json`, creates a GitHub Release with the `.vsix`, and publishes to whichever stores have secrets configured (`VSCE_PAT` / `OVSX_PAT`).

```bash
npm version patch && git push --follow-tags
```

---

## Support & Feedback

If **Blood Toolkit** helps you write Blood faster:

- ⭐ **Give it a star on GitHub**: [TarunVishwakarma1/blood-lang](https://github.com/TarunVishwakarma1/blood-lang)
- 🐛 **Have an issue or feature idea?** Raise an issue on [GitHub Issues](https://github.com/TarunVishwakarma1/blood-lang/issues)
- ❤️ **Rate & review it**: [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=TarunVishwakarma.blood-toolkit&ssr=false#review-details) · [Open VSX](https://open-vsx.org/extension/TarunVishwakarma/blood-toolkit/reviews)

---

## License

[MIT](LICENSE) © Tarun Vishwakarma
