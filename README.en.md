# TimelineDeck

[日本語](README.md) · **English**

TimelineDeck is a tiling browser designed specifically for browsing [X](https://x.com/).

![Growing from one Home tile to eight, then hiding the sidebar and toolbar until only posts fill the window](docs/demo.en.gif)

## Try it now

Paste this into a terminal on Windows 10 or 11. It installs the latest alpha and opens it.

```powershell
powershell -c "irm https://raw.githubusercontent.com/htanaka1234/TimelineDeck/main/install.ps1 | iex"
```

**You can explore the demo shown above without signing in to X.** Close the sign-in window that opens first.

No administrator rights are needed. The [script](install.ps1) picks the x64 or ARM64 build and checks the download's SHA-256. The installer is unsigned. To update, quit the app with **Ctrl + Q** and run the command again. To uninstall, open Installed apps in Windows Settings.

The app starts in Japanese. To switch, open **設定** (Settings) → **表示** (Appearance) → **言語** (Language) and choose **English**. Press **F9** if the sidebar is hidden.

## Features

- **Hide the controls and fill the window with posts.** Unpin the sidebar and toolbar to hide them automatically, then move the pointer to the window edge to bring them back. Tile controls also appear only when needed. Turn off page headings in tile settings to match the end of the demo above.
- **Arrange decks across windows.** Keep Home and Notifications on one monitor and work lists and searches on another.
- **Mix accounts in one deck.** Choose a primary account for posting and searching in each deck. Pick a different account for any tile. Each account has its own saved searches and browser preference.
- **Filter what you read.** Combine blocked and allowed words, author regions and post languages in each tile. Words can also be regular expressions. Set separate region and language rules for quotes and replies.
- **Manage X rate limits.** Check remaining requests and reset times in the sidebar. Choose how much to reserve for manual use. When requests run low, TimelineDeck slows tiles sharing a limit by the same factor, preserving their relative refresh intervals.

X Corp. does not provide or endorse this app.

![Dragging the Work deck by its title bar over the Personal deck, with both windows open](docs/preview.en.png)

The Personal window in the background shows Haru’s Home and Notifications. The Work window stacks Haru Studio’s bookmarks above Haru’s personal mentions on the left, with photo search results on the right. Hold **Ctrl** to see each tile’s number. The example uses fictional accounts and posts.

**[TimelineDeck Air](apps/lite/README.md)** is a Windows x64 alternative using WebView2. In development tests with 24 visible columns, private memory was 319 MiB for Air and 1,191 MiB for Electron. [Conditions and startup results](docs/releases/v1.0.0-alpha.9.md#english)

## Download the installer yourself

1. Download the installer from [GitHub Releases](https://github.com/htanaka1234/TimelineDeck/releases). Choose `-x64.exe` for Intel or AMD PCs and `-arm64.exe` for Arm PCs. Alpha builds are unsigned.
2. Run the installer and confirm the installation folder.
3. For a new installation, select **保存して完了** (Save and finish) in **保存先と設定の復元** (Storage and restore).

## Add your first tile

1. Select **Sign in to X** at the top right. Press **F10** to reveal the toolbar.
2. Sign in and review your account settings. Select **Finish and add a tile**.
3. Choose **Home** or another timeline. Select **Add tile** in the sidebar to add notifications, lists or search results.

**The × button closes all decks and leaves TimelineDeck in the system tray.** Double-click its icon to restore those decks. To quit, use the power button at the bottom right of the sidebar or press **Ctrl + Q**.

## Guides

- [Sign-in, decks, accounts, tiles and search](docs/usage.en.md)
- [Updates, portable builds and restoring settings](docs/maintenance.en.md)
- [Development, tests and CI](docs/development.en.md)
- The [macOS preview](docs/development.en.md#macos-preview) requires Apple silicon (arm64).
- The [Linux preview](docs/development.en.md#linux-preview) targets x64. Closing the last window quits the app.
- [Shared specifications and host support](docs/specs/README.md) / [Update workflow](docs/specs/workflow.md) (Japanese)
- [Image credits](NOTICE.txt)

## License

TimelineDeck is available under the [MIT License](LICENSE). You may modify and redistribute the code with the copyright and permission notices intact. Demo images and third-party libraries have separate terms.
