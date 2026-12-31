# Blood Toolkit for VS Code (`blood-toolkit`)

Full-featured VS Code extension for the [Blood](https://blood-lang.org) programming language (`v0.4.0`), combining `blood lsp --stdio` with live compiler queries (`blood check`, `blood lint`, `blood map`, `blood show`, `blood test`, `blood build`, `blood guide`, `blood pkg`).

## Features
- **Icons & sidebar** — `.blood` file icons (`icons/blood-dark.svg`, `icons/blood-light.svg`), extension icon (`icons/blood.png`), and **Blood → Outline & Hotspots** activity bar view (`blood map --outline --hotspots --smells`).
- **Native LSP client** — wired to `blood lsp --stdio` with live error/warning counts in the status bar and `blood.lsp.trace`.
- **Prettier-style auto-formatter** — `formatOnSave`, **Format Selection**, and `printWidth` wrapping for long parameter lists, struct literals, and chained method calls (raw strings & comments preserved).
- **Live & full-span diagnostics** — runs `blood check --json --all-errors` and `blood lint --json` (mirroring dirty `.blood` buffers into a temp copy for live feedback while typing, toggleable via `blood.diagnostics.live`).
- **Verified Blood 0.0.28 Quick Fixes**:
  - `unhandled_failure`: add `?`, wrap in `try { expr? } catch { E { .. } => {} }`, append `?? ()`, or add error to `fails { ... }`.
  - `service_wiring`: add service to `needs { ... }` or wrap in `provide { S } { ... }`.
  - `extra_struct_field`: remove unknown field.
  - `unused_needs`: remove unused entry from `needs { ... }`.
  - One-click **Open Blood Guide: `<topic>`** directly from errors.
- **Built-in `blood guide` viewer** — `Blood: Open Guide` renders offline compiler guides in a side-pane webview.
- **Effect & Failure Origin Trace** — `Blood: Trace Effects & Failures` lists exact lines/calls inside the enclosing function introducing `needs` or `fails`.
- **Smart completions & persistent `std` cache** — instant live workspace scanning merged with `blood map`, all 53 expanded `std` services (382 service ops including `std.sys.Stdio.write_out`), lazy `enum`/`struct` expansion, scoped `namespace` + `priv` filtering, `"$var"` string interpolation, and persistent cache in `globalStorageUri`.
- **Inlay Hints** — inferred `let` types (with `Copy` / affine ownership tooltips), call-site parameter names, and inline `[needs … · fails …]` badges.
- **Semantic Tokens** — namespaces, types, structs, enums, services/traits, `std` (`defaultLibrary`), and `mut` bindings.
- **Scope- & namespace-aware References & Rename** — separates local bindings from `namespace.fn` symbols across files.
- **Native Test Explorer & CodeLens** — Testing sidebar (`blood test --list --json` / `blood test --json`) + `▶ Run Test`, `▶ Run`, and caller counts.
- **Debugging & `package.blood` support** — `Blood: Build & Debug Binary` (`blood build --dev --symbols` + CodeLLDB/cppdbg) and `blood pkg add/update/info`.

## Development
```bash
npm install
npm run verify      # validate JSON + type-check + bundle + unit tests
npm run validate    # validate manifests and required package.json fields
npm test            # run pure unit tests
npm run vsix        # package .vsix with vsce
```

## CI/CD & Releases
- **CI** (`.github/workflows/ci.yml`): runs on pushes/PRs to `main` across Ubuntu & macOS (`validate`, `check-types`, `test`, `package`) and uploads a preview `.vsix` artifact.
- **Release** (`.github/workflows/release.yml`): runs on `v*` tags (and manual `workflow_dispatch` with a `dry_run` toggle). Verifies the tag matches `package.json`, creates a GitHub Release with the `.vsix` attached, and automatically publishes to whichever stores have secrets configured:
  - `VSCE_PAT` — Azure DevOps PAT with **Marketplace → Manage** scope
  - `OVSX_PAT` — Open VSX access token (after `TarunVishwakarma` namespace approval)

To ship a new release:
```bash
npm version patch   # bumps package.json + creates vX.Y.Z commit & tag
git push --follow-tags
```
