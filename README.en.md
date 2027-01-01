# TimelineDeck

[日本語](README.md) · **English**

TimelineDeck is a desktop app for viewing multiple [X](https://x.com/) timelines side by side.

![Growing from one Home tile to eight, then hiding the sidebar and toolbar until only posts fill the window](docs/demo.en.gif)

## Try it now

Open Windows Terminal on Windows 10 or 11 (search for **Terminal** in the Start menu), paste this line, and press **Enter** to install and open the latest test build.

```powershell
powershell -c "irm https://raw.githubusercontent.com/htanaka1234/TimelineDeck/main/install.ps1 | iex"
```

**You can explore the demo shown above without signing in to X.** Close the sign-in window that opens first.

No administrator rights are needed. The [script](install.ps1) detects your CPU architecture (x64 or ARM64) and checks the installer’s SHA-256 hash against the published value. Windows may display a warning because this test build is unsigned. To upgrade from an alpha, quit the app with **Ctrl + Q** and run the command again. To uninstall, open **Installed apps** in Windows Settings.

The app starts in Japanese. To switch, open **設定** (Settings) → **全般** (General) → **言語** (Language) and choose **English**. Press **F9** if the sidebar is hidden.

## Features

- **Hide controls and fill the window with posts.** Unpin the sidebar and toolbar to hide them automatically, then move the pointer to the window edge to bring them back. Tile controls also appear only when needed. Turn off **X page header** in tile settings to match the end of the demo above.
- **Arrange decks across windows.** Keep Home and Notifications on one monitor and work lists and searches on another.
- **Mix accounts in one deck.** Choose a primary account for posting and searching in each deck. Pick a different account for any tile. Each account has its own saved searches and browser preference.
- **Filter what you read.** Combine blocked and allowed words, author regions and post languages in each tile. Word filters also support [regular expressions](docs/usage.en.md#use-regular-expressions). Set separate region and language rules for quotes and replies.
- **Manage X rate limits.** X limits the number of requests you can make in a given period. Check remaining requests and reset times in the sidebar. Reserve a share for manual browsing. TimelineDeck slows automatic refreshes across tiles that share a limit as requests run low.

X Corp. does not provide or endorse this app.

![Dragging the Work deck by its title bar over the Personal deck, with both windows open](docs/preview.en.png)

The Personal window in the background shows Haru’s Home and Notifications. The Work window stacks Haru Studio’s bookmarks above Haru’s personal mentions on the left, with photo search results on the right. Hold **Ctrl** to see each tile’s number. The example uses fictional accounts and posts.

On Windows x64, **[TimelineDeck Air](apps/lite/README.md)** offers a lower-memory alternative to the standard Electron edition. In a 24-column development test, median memory use (Private Bytes) was 319 MiB for Air and 1,191 MiB for Electron. [Test conditions and startup results](docs/releases/v1.0.0-alpha.9.md#english)

Idle memory use with 14 tiles and X's official web client. Shared mode puts an account's tiles in one page; it is experimental and off by default.

| | Standard | Shared |
| --- | ---: | ---: |
| Electron | 1,154 MiB | 657 MiB |
| Air | 1,196 MiB | 617 MiB |

**[CPU and memory comparison with test conditions](docs/performance.md#english)**

## Download the installer yourself

1. Download the installer from [GitHub Releases](https://github.com/htanaka1234/TimelineDeck/releases). Pick `-x64.exe` for most Windows PCs, or `-arm64.exe` for Arm-based PCs such as Snapdragon. Because this is an unsigned early test build, Windows may show a warning screen when you run it.
2. Run the installer and confirm the installation folder.
3. For a new installation, select **保存して完了** (Save and finish) in **保存先と設定の復元** (Storage and restore).

## Add your first tile

1. On first launch, the X sign-in window opens automatically. You can close it to try the demo first, then select **Sign in to X** at the top right (press **F10** if the toolbar is hidden).
2. Sign in and review your account settings. Select **Finish and add a tile**.
3. Choose **Home** or another timeline. Select **Add tile** in the sidebar to add notifications, lists or search results.

**Closing the window with × does not quit the app.** Its icon stays in the system tray (the notification area near the clock). Double-click it to restore hidden decks. To quit, use the power button at the bottom right of the sidebar or press **Ctrl + Q**.

## Guides

- [Sign-in, decks, accounts, tiles and search](docs/usage.en.md)
- [Updates, ZIP builds and restoring settings](docs/maintenance.en.md)
- [CPU and memory: Electron and Air](docs/performance.md#english)

## For developers

- [Development, tests and CI](docs/development.en.md)
- The [macOS preview](docs/development.en.md#macos-preview) requires Apple silicon (arm64).
- The [Linux preview](docs/development.en.md#linux-preview) targets x64. Closing the last window quits the app.
- [Shared specifications and host support](docs/specs/README.md) / [Update workflow](docs/specs/workflow.md) (Japanese)
- [Image credits](NOTICE.txt)

## License

TimelineDeck is available under the [MIT License](LICENSE). You may modify and redistribute the code with the copyright and permission notices intact. Demo images and third-party libraries have separate terms.
