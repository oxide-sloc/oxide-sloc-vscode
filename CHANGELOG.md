# Changelog

All notable changes to the oxide-sloc VS Code extension are documented here.

## [0.2.0] - 2026-12-02

### Added

- **Download / Update Binary** command and panel button: fetch the latest `oxide-sloc`
  release for the current platform from GitHub, verify its SHA-256, install it into extension
  storage, and set `oxideSloc.binaryPath` automatically — no separate install step.
- `oxideSloc.releaseRepo` setting (machine-scoped) to point the downloader at a trusted
  mirror or fork.
- `upstream-watch` workflow that opens a tracking issue when a newer `oxide-sloc` release
  ships, keeping the extension linked to the latest tool version.
- `publish` workflow now packages the `.vsix` and attaches it to the GitHub Release.

### Security

- Declared Workspace Trust support: the `oxide-sloc` binary is never run in Restricted Mode;
  analysis and the web UI require a trusted workspace.
- Made `oxideSloc.binaryPath`, `oxideSloc.configPath`, and `oxideSloc.analyzeFlags`
  machine-scoped so a workspace's committed settings cannot redirect the executable or inject flags.
- Added a Content-Security-Policy to the HTML report webview, blocking any external
  load/exfiltration while keeping the report's inline charts working.

### Fixed

- `oxideSloc.report.useBinaryOpen` now actually passes `--open` to oxide-sloc (previously a no-op).

### Changed

- Bundled the extension with esbuild for faster activation and a smaller VSIX.
- Deferred the binary version probe off the activation path so startup isn't blocked.

## [0.1.0] - Initial release

- Analyze the workspace or the current file/folder via the command palette or context menus.
- Status-bar item showing the workspace code-line count, refreshed on demand (and on save when enabled).
- Open the generated HTML report in the default browser or a webview panel.
- Start/stop the oxide-sloc web UI from within VS Code.
- Configurable binary path (setting, `SLOC_BIN`/`OXIDE_SLOC`, or `PATH`), extra analyze flags, and config file.
- oxide-sloc exit-code gates (warnings, below-threshold, budget, baseline growth, complexity) surfaced as notifications.
