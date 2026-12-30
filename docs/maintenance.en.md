# Updates and restoring settings

[日本語](maintenance.md) · **English** · [First installation](../README.en.md) · [User guide](usage.en.md)

## Installer and portable ZIP

On Windows, TimelineDeck (Electron) and TimelineDeck Air check [GitHub Releases](https://github.com/htanaka1234/TimelineDeck/releases) at startup and every six hours. They download new versions in the background and verify the file size and SHA-256 hash against the published values. Beta versions update to newer betas and stable releases. Stable versions only update to stable releases.

1. When the notification appears, finish your work and select **App update** in the sidebar. You can also open **Settings → About** to check for updates or select **Retry** if a download failed.
2. Select **Update and restart**. Your accounts, decks and settings carry over. Quitting normally does not install the update.

The installer updates the existing installation. ZIP updates keep the old folder. Electron extracts the new version to Downloads. Air extracts it to a new folder in the same parent directory as the current one. Open the new executable next time.

## Update manually

If your version predates automatic updates, install a newer version manually once. Because test builds are unsigned, Windows may show a warning screen when you run the installer.

1. Download the installer for your CPU architecture. Choose `-x64.exe` for x64 PCs or `-arm64.exe` for Arm PCs. Quit TimelineDeck with **Ctrl + Q** or **Quit TimelineDeck** in the system tray menu, then run the installer.
2. Check the destination. By default, the installer uses `%LOCALAPPDATA%\Programs\TimelineDeck` for the current Windows user and adds a Start menu entry. The desktop shortcut is optional.
3. After setup copies the files, **Storage and restore** opens. Skip file selection to keep your settings. To restore an export, select **Choose settings file (JSON)**.
4. Check **Profile folder** and **Session folder**. Keep the defaults for a first installation. Choose **Restore and finish** or **Save and finish**. If you choose **Set up later**, open **Settings → Data → Storage and restore** in the app later.

To update, install the new version in the same folder. To uninstall, go to **Windows Settings → Apps → Installed apps**. Uninstalling leaves your settings and sign-in data in place.

For the ZIP version, right-click the downloaded file, choose **Extract All**, and run `TimelineDeck.exe` from the extracted folder (running it directly inside the ZIP will not work). It shares settings with the installed version.

Note: Updates are also manual when you launch with `--user-data-dir` or Air’s `--data-dir`. Each download has a matching `.sha256` checksum file.

## Upgrading from previous versions

In α6, each existing column opens as one tile in its own column. Its order, width, account and filters carry over.

- On upgrade from α5.1 or earlier, each existing account gets a one-time copy of the saved searches. You can then edit each copy separately. Accounts added later start without these copies.
- Notifications refresh when the unread count rises, even if the previous interval was zero. Mentions and other tile types retain their own settings.
- Intervals in minutes are converted to seconds. Disabled tiles stay disabled. If Home had both automatic display of new posts and periodic refresh enabled, the shorter interval is used.

## Storage and restore

The Electron edition stores settings in `%APPDATA%\TimelineDeck\deck.json`. Select **Settings → Data → Open folder** to open the containing folder. Select **Export settings (JSON)** to save a `.json` backup. For Air, see [Import from Electron](../apps/lite/README.md#electron-版からの移行--import-from-electron).

When upgrading from α3.1 or earlier, quit the old app and install the new one in the same location. If the new settings file is missing, the first launch imports `%APPDATA%\My TweetDeck\deck.json`. Keep the old folder because your data folders still point to it.

| Data | Location |
| --- | --- |
| Decks, tiles, account names and IDs, saved searches, appearance, snoozed topics and folder paths | `deck.json` |
| Paths to external browsers selected with **Browse…** | `browsers.json` next to `deck.json` |
| Open decks, window positions, sizes and maximized states | `window.json` in the profile folder |
| Interface data, download settings and extensions | **Profile folder** |
| Cookies, sign-in sessions and cached files for each account | **Session folder** |

In Electron, both folders default to `%APPDATA%\TimelineDeck`. Choose dedicated, writable folders outside the app folder. Avoid drive roots such as `C:\`. Air stores extensions in the session folder.

**Restoring a backup.** Review the selected JSON file before applying it. If it contains folder paths from another PC, update them before saving. Older backups keep your current paths. Before replacing existing settings, Electron saves a copy as `deck.json.<timestamp>.bak`. Restoring from inside the app restarts it after saving.

The export includes browser preferences but omits paths to browser executables. If a browser is missing on another PC, links open in your system default browser. Use **Browse…** to pick the browser again.

**Exported JSON files exclude cookies and installed extensions.** Changing a folder does not move existing files. With a new folder or another PC, sign in to X again. Removing an account clears its tiles, saved searches and sign-in data in TimelineDeck. Your X account stays active.
