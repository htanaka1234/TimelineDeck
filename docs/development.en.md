# Developing TimelineDeck

[日本語](development.md) · **English** · [Installation](../README.en.md) · [Updates and restore](maintenance.en.md)

## Run from source

Development uses Windows x64, Node.js 24 and npm 12. Windows source builds also require Visual Studio Build Tools with **Desktop development with C++** (MSVC and the Windows SDK). For ARM64 builds, add the ARM64 MSVC tools. Prebuilt releases include the compiled helper.

Run these commands at the repository root. `npm ci` installs dependencies and links the npm workspaces.
The first install needs access to the npm registry and Electron downloads.

```powershell
npm ci
npm start
```

[npm scripts](../package.json) · [Shared specifications](specs/README.md) · [Manual checks](specs/manual.md) · [Image credits](../NOTICE.txt)

## Where to add features

Prototype in Electron first. When behavior or permissions change, follow the [specification workflow](specs/workflow.md) (Japanese). Update the affected requirements and checks in the same PR. Advance a host’s revision only after verifying that host.

Keep shared decisions in `packages/core` so they can run without Electron. Use `packages/web` for React, `packages/guest` for X page scripts, `packages/dom` for shared DOM functions, `apps/electron` for windows and sessions, and `packages/platform` for files and OS integration.

To reuse the interface in another host, implement [DeckHost](../packages/core/src/deck.ts) and expose the result of `createDeckClient` only to the local interface. Never expose `window.deck` to X pages. Verify the main frame and origin before passing a [GuestHost](../packages/core/src/layout.ts) to [startGuest](../packages/guest/src/guest.ts) in an isolated execution context.

A tile's automatic refresh lives in [TileRefresh](../packages/core/src/tile-refresh.ts), and the X requests a tile watches and holds are decided in [traffic](../packages/core/src/traffic.ts). Another host implements only the view operations in `TilePort` (sending commands, wheel input, capturing the page, background throttling) and calls `timelineRequest` and `holdsTimelineRequest` from its network events. `timelineRequest` ignores anything other than HTTPS traffic to X or Twitter, so a host can pass every network event as it is.

Every guest message passes through [parseGuestSignal](../packages/core/src/guest-signals.ts) first. It only checks the shape of the input and does not authenticate the sender. Checking the main frame and the X origin cannot tell the page's own scripts from the isolated guest. On a host without an isolated message channel, never start account actions such as follow or unfollow from a guest message alone; allow them only from the app's own interface. When implementing such a host, add a test that a message sent from the page's own scripts cannot start an account action.

### Connect a host over JSON

Electron keeps its IPC adapter. For string transports, bind one [TextPort](../packages/core/src/wire.ts) per document. Check the sender frame, origin and tile owner on the native side. Close the connection on navigation.

- Expose the client returned by [connectDeck](../packages/core/src/wire-deck.ts) before React starts. Check client.capabilities for optional features. The JSON deck currently negotiates web tiles.
- Pass the host returned by [connectGuest](../packages/core/src/wire-guest.ts) to startGuest in the isolated X main frame. Send config after subscription. Only negotiate pageRates when native response monitoring is unavailable. Run [observeTimeline](../packages/guest/src/observe.ts) in the page world, relay only the readings and retain its cleanup function. Supply the current account and operation to RateLimits.observePage. Unreadable limits remain unknown. This cannot block X's own requests.
- Validate media URLs again with [mediaURL](../packages/core/src/media.ts) on the receiver. Use one [mediaReceiver](../packages/platform/src/media-transfer.ts) per document and close it on disconnect. The host chooses the destination. Consume the temporary file before the save callback returns.

Run `node tests/wire-ui.mjs` after building. This uses a local fixture. WebView2 and Android still need device tests.

## Linux preview

The preview targets Ubuntu 24.04 LTS x64 on X11 and Wayland. Get the archive and its checksum from a [Linux CI](../.github/workflows/linux.yml) artifact or a local build. In a fresh directory containing both files, run these commands as a regular user.

```sh
sha256sum --check TimelineDeck-linux-x64.tar.gz.sha256 &&
tar -xzf TimelineDeck-linux-x64.tar.gz &&
./TimelineDeck-linux-x64/TimelineDeck
```

The app exits when you close its last window. To update, quit the app and extract the new version into a separate directory. Linux does not track coverage by other windows or screen lock. Suspension on minimize depends on the desktop sending a minimize event.

To build, use x64 Node.js 24 on Linux, npm, GNU tar and sha256sum. Run `npm ci`, `npm test` and `npm run package:linux` in the repository root. The archive and checksum appear in `out/`.

On X11 with a window manager, run `npm run test:linux:smoke -- --ozone-platform=x11 --require-minimize`. On Wayland, run `npm run test:linux:smoke -- --ozone-platform=wayland`. Each test checks the checksum, extracts the archive and starts the sandboxed app with a temporary profile. It opens two decks and checks settings and a test cookie after restart. No X account is required.

## macOS preview

On a Mac with Apple silicon, install the arm64 version of Node.js 24 with development headers and the Xcode Command Line Tools. Run these commands from the repository root.

```sh
npm ci
npm test
npm run package:mac
npm run test:mac
```

[macOS CI](../.github/workflows/macos.yml) keeps the verified ZIP and checksum in `TimelineDeck-macos-arm64-preview` for seven days. The preview has no Developer ID signature or notarization.

For pull requests, [macos-pr.yml](../.github/workflows/macos-pr.yml) queues both `macos-26` and `macos-15` and tests on the first one that starts, trying again for about 45 minutes. Failed tests fail `macOS tests`. If no runner becomes available, that check passes and `macOS NOT tested (no runner)` runs instead of being skipped: nothing was tested on macOS. It does not run for forks. Start "macOS preview" by hand to test such a commit, and always before publishing a macOS version.

## Windows verification and distribution

After building, run `node tests/web-tile.mjs` for offline extension checks. The optional `npm run test:extensions` command downloads and runs [ten Chrome Web Store extensions](store-extensions.md) in a temporary profile. It sends a fixed German sentence to Google Translate. The image tests simulate the save dialog response and verify the saved PNG files.

Run `npm run check` and `npm test` after implementation changes. Run UI checks sequentially. For a packaged build, run `npm run package` and follow the `--packaged` commands in [CI](../.github/workflows/ci.yml) in order. Profiles and screenshots remain in `.test-*`. The separate `npm run test:login` command connects to the live X sign-in form without entering credentials.

The first installer build uses PowerShell 7 to download [Inno Setup](https://jrsoftware.org/inno-setup/downloads/verify) and verify its SHA-256 and publisher signature before extraction. Silent installation skips settings restoration. Only when the app supplies `/UPDATEPID` does silent setup wait for the previous process to exit and launch the updated app after installation. The installer check stops if it finds an existing registration or conflicting shortcut.

Build for ARM64 with `npm run package -- arm64`. Standard Windows builds select the newest compatible asset among the 20 most recent GitHub releases. Use a `v<version>` tag and the [published naming convention](releases/v1.0.0-beta.1.md). GitHub must provide a SHA-256 digest. Electron uses `repository.url` or falls back to `homepage` in the root `package.json`. Reserve `wingetId` and `updateFeed` for custom distribution.

After building, run `node tests/app-update.mjs` to check notifications, checksum failures, retries and installer arguments. See the [Air release tests](../apps/lite/README.md) and [manual checks](specs/manual.md#update-02). [CI artifacts](https://github.com/htanaka1234/TimelineDeck/actions/workflows/ci.yml) expire after one day. Publishing to GitHub Releases is a separate manual step.

### Submitting to WinGet

After publishing a release, run `node scripts/winget.mjs` to write manifests for the newest version to `out/winget`. Pass a tag to choose another version. Run the [WinGet](../.github/workflows/winget.yml) workflow by hand to test them. Then copy everything under `manifests` into a fork of [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) and open a pull request titled `New version: htanaka1234.TimelineDeck version <version>`. The [prerelease cleanup](../.github/workflows/prerelease-retention.yml) keeps versions that are listed in WinGet or under review with that title.
