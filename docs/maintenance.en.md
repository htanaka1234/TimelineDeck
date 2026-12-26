# Updates and restoring settings

[日本語](maintenance.md) · **English** · [First installation](../README.en.md) · [User guide](usage.en.md)

## Installer and portable ZIP

On Windows, TimelineDeck and TimelineDeck Air check [GitHub Releases](https://github.com/htanaka1234/TimelineDeck/releases) at startup and every six hours. When a new version is available, they download it in the background and verify that the file is intact. Test (alpha) versions update to newer alphas and stable releases. Stable versions only update to stable releases.

1. When the notification appears, finish your work and select **App update** in the sidebar. You can also open **Settings → About** to check for updates or select **Retry** if a download failed.
2. Select **Update and restart**. Your accounts, decks and settings carry over. Quitting normally does not install the update.

The installer updates the existing installation. ZIP updates keep the old folder and create the new folder in Downloads for the standard version or beside the old folder for Air. Open the new executable next time.

## Update manually

If your version predates automatic updates, install a newer version manually once. Because alpha builds are unsigned, Windows may show a warning screen when you run the installer.

1. Download the installer for the release you want: `-x64.exe` for most Windows PCs, or `-arm64.exe` for Arm PCs. Quit TimelineDeck completely with **Ctrl + Q** or **Quit TimelineDeck** in the tray menu, then run the installer.
2. Check the destination. By default, the installer uses `%LOCALAPPDATA%\Programs\TimelineDeck` for the current Windows user and adds a Start menu entry. The desktop shortcut is optional.
3. After the files are copied, **保存先と設定の復元** (Storage and restore) opens. Skip the backup step to keep your current settings, or select **バックアップファイルを選ぶ** (Choose backup file) to import a previous backup.
4. Check both storage folders (first-time users can keep the defaults) and choose **Restore and finish** or **Save and finish**. If you choose **Set up later**, open **Settings → Data → Storage and restore** in the app later.

To update, install the new version in the same folder. To uninstall, go to **Windows Settings → Apps → Installed apps**. Uninstalling leaves your settings and sign-in data in place.

For the ZIP version, right-click the downloaded file, choose **Extract All**, and run `TimelineDeck.exe` from the extracted folder (running it directly inside the ZIP will not work). It shares settings with the installed version.

Note: Updates are also manual when you launch with `--user-data-dir` or Air’s `--data-dir`. Each download has a matching `.sha256` checksum file.

## Upgrading from previous versions

In α6, each existing column opens as one tile in its own column. Its order, width, account and filters carry over.

- On upgrade from α5.1 or earlier, each existing account gets a one-time copy of the saved searches. You can then edit each copy separately. Accounts added later start without these copies.
- Notifications refresh when the unread count rises, even if the previous interval was zero. Mentions and other tile types retain their own settings.
- Intervals in minutes are converted to seconds. Disabled tiles stay disabled. If Home had both automatic display of new posts and periodic refresh enabled, the shorter interval is used.

## Storage and restore

First-time users can keep the default folders. To open the settings folder directly, use **Settings → Data → Open folder** (the file is fixed at `%APPDATA%\TimelineDeck\deck.json`). Select **Save settings backup** there to save a `.json` backup file.

When upgrading from α3.1 or earlier, quit the old app and install the new one in the same location. If the new settings file is missing, the first launch imports `%APPDATA%\My TweetDeck\deck.json`. Keep the old folder because your data folders still point to it.

| Data | Location |
| --- | --- |
| Decks, tiles, account names and IDs, saved searches, appearance, snoozed topics and folder paths | `deck.json` |
| Paths to external browsers selected with **Browse…** | `browsers.json` next to `deck.json` |
| Open decks, window positions, sizes and maximized states | `window.json` in the app data folder |
| App data (and extensions in the standard version) | **App data folder** |
| Per-account X sign-in data and temporary files (and extensions in Air) | **Sign-in data folder** |

Both folders default to `%APPDATA%\TimelineDeck` in the standard app. Choose dedicated, writable folders outside the app folder and drive root (such as `C:\`).

**Restoring a backup.** Review the backup file before applying it. If it contains folder paths from another PC, update them before saving. Older backups keep your current paths. Before replacing existing settings, TimelineDeck saves a copy as `deck.json.<timestamp>.bak`. Restoring from inside the app restarts it after saving.

The backup includes browser preferences but omits local app paths. If a browser is missing on another PC, links open in your system default browser. Use **Browse…** to pick the browser again.

**Backups do not include X sign-in sessions or installed extensions.** Changing a folder does not move existing files. On Windows and Linux, sign-in data is encrypted for your PC and user account and cannot be copied to another PC. With a new folder or another PC, sign in to X again. Removing an account clears only its local data in TimelineDeck and never deletes your X account.
