# Developing TimelineDeck

[日本語](development.md) · **English** · [Installation](../README.en.md) · [Updates and restore](maintenance.en.md)

## Run from source

Development uses Windows x64, Node.js 24 and npm 12. Windows source builds also require Visual Studio Build Tools with **Desktop development with C++** (MSVC and the Windows SDK). For ARM64 builds, add the ARM64 MSVC tools. Prebuilt releases include the compiled helper.

The first install needs access to the npm registry and Electron downloads.

```powershell
npm ci
npm start
```

| Command | What it does |
| --- | --- |
| `npm run check` | Type-check the TypeScript sources. |
| `npm test` | Build and run the unit tests. |
| `npm run test:ui` | Exercise the demo in a dedicated profile and test account isolation and the composer with local fixtures. |
| `npm run test:storage` | Test settings restoration, separate storage folders and session persistence across restarts in temporary folders. |
| `npm run test:login` | Open the real X sign-in form in a dedicated signed-out profile without entering credentials. |
| `npm run package` | Write the Windows executable and supporting files to `out`. |
| `npm run package -- arm64` | Build for Windows ARM64. |
| `npm run zip` | Package the existing Windows x64 build as a ZIP and produce a `.sha256` file. |
| `npm run installer` | Build the Windows x64 app, installer and `.sha256` file in `out`. |
| `npm run test:installer` | Test a temporary installation, upgrade, settings restoration and uninstall. The test stops if it detects an existing registration or conflicting shortcut. |
| `node tests/desktop.mjs --packaged` | Test the demo and restoration in the packaged Windows x64 app. |
| `node tests/scaling.mjs --packaged` | Check that dragging a deck and repeatedly restoring it from maximized preserves its pixel size at 125% display scaling. Verify that both sides of the active tile remain visible. |
| `node tests/tiles.mjs --packaged` | Test vertical stacks, keyboard navigation, locked heights, divider drags, native view bounds and number overlays. |
| `node tests/multiwindow.mjs --packaged` | Test concurrent edits, drafts, tray behavior, which decks reopen, tile expiry, scroll restoration, closing during a refresh while maximized, window sizing, shared sessions and shared rate limits. |
| `node tests/views.mjs --packaged` | Exercise local X fixtures in the packaged Windows x64 app. |
| `node tests/topics.mjs --packaged` | Test repeated topic snoozing, unread count changes and marking notifications as read with a simulated account. |
| `node tests/filters.mjs --packaged` | Verify region and language filters for timelines, quotes and replies, including applying rules to an account or all decks. |
| `node tests/home-words.mjs --packaged` | Check Home tabs, word rules and precedence, column resizing, compact image, video and link previews, horizontal galleries and blur. |
| `node tests/incremental.mjs --packaged` | Check incremental refresh, jumps between timeline starts, scroll restoration, rate limits and pausing and resuming automatic updates. |
| `node tests/portable.mjs` | Check the ZIP’s SHA-256 and compare every extracted file against the build. |

The first installer build uses PowerShell 7 to download [Inno Setup 7.1.1](https://github.com/jrsoftware/issrc/releases/tag/is-7_1_1), verify its SHA-256 and [publisher signature](https://jrsoftware.org/inno-setup/downloads/verify), then extract it to `node_modules\.cache`. Silent installation skips interactive settings restoration and automatic launch.

`scripts/windows.mjs` compiles `src/window.c` into `window.dll`. The DLL preserves window dimensions during deck moves and handles click activation and the tray host's IME. Packaged builds ship the DLL in `resources`.

`tests/incremental.mjs` runs `tests/activation.mjs`, which sends `WM_MOUSEACTIVATE` to a transparent test deck to check window order, click location and jump button visibility. It also runs `tests/profile-card.mjs` to check minimum-width cards and cache reuse with local pages. `tests/multiwindow.mjs` checks the tray host’s input context and right-click menu.

Tests store profiles and screenshots in `.test-*`. See [NOTICE.txt](../NOTICE.txt) for image credits.

## Update settings for distribution builds

In `package.json`, set `repository.url` for feedback, `wingetId` for the registered package and `updateFeed` for [Electron updates](https://www.electronjs.org/docs/latest/api/auto-updater).

When a ZIP build has an update source configured, it looks for `TimelineDeck-win32-x64.zip` or `TimelineDeck-win32-arm64.zip` in a stable GitHub release. Once the user approves a download, the app verifies the SHA-256 from GitHub’s release metadata, extracts the archive into Downloads and restarts using the new build. The old version stays in its original folder.

## Continuous integration

Pushes and pull requests to `main` run CI. You can also trigger the [GitHub Actions workflow](https://github.com/htanaka1234/TimelineDeck/actions/workflows/ci.yml) manually.

Windows Server 2025 runs `npm ci` with Node.js 24.23.0. The job checks types, runs unit tests, builds for Windows x64, tests installation and settings restoration, exercises the interface and verifies the ZIP. UI tests use local fixtures. The live X check, `npm run test:login`, runs separately from CI.

UI tests run sequentially. During tests only, Electron subscribes to frames so hidden windows keep painting. Normal rendering and automatic refresh are unaffected. To reproduce the tests locally, run `npm run package`, then run the commands marked `--packaged` above in order.

After a successful push to `main`, the `TimelineDeck-win32-x64` workflow artifact contains the installer, ZIP and both `.sha256` files for one day. Publishing to GitHub Releases is a separate manual step.
