# Updates and restoring settings

[日本語](maintenance.md) · **English** · [First installation](../README.en.md) · [User guide](usage.en.md)

## Installer and portable ZIP

On Windows, TimelineDeck and TimelineDeck Air check [GitHub Releases](https://github.com/htanaka1234/TimelineDeck/releases) at startup and every six hours. They download updates in the background and verify the file size and SHA-256 digest. Alpha versions can receive newer alphas and stable releases. Stable versions only receive stable releases.

1. When the notification appears, finish your work and select **App update** in the sidebar. You can also open **Settings → About** to check for updates or select **Retry** if a download failed.
2. Select **Update and restart**. Your accounts, decks and settings carry over. Quitting normally leaves the current version in place.

The installer updates the existing installation. ZIP updates keep the old folder and start the new copy in Downloads for Electron or beside the old folder for Air. Use the new executable on subsequent launches.

## Update manually

If your version predates automatic updates, install a version with this feature manually once. Updates are also manual when you launch with `--user-data-dir` or Air’s `--data-dir`. Alpha builds are unsigned. Each download has a matching `.sha256` file.

1. Download `TimelineDeck-Setup-<version>-x64.exe` for the release you want. Quit TimelineDeck with **Ctrl + Q** or **Quit TimelineDeck** in the system tray, then run the installer.
2. Check the destination. By default, the installer uses `%LOCALAPPDATA%\Programs\TimelineDeck` for the current Windows user and adds a Start menu entry. The desktop shortcut is optional.
3. After the files are copied, **保存先と設定の復元** (Storage and restore) opens. To import settings, select **JSON を選択** (Choose JSON) and open a previous export. Skip this step to keep your current settings.
4. Check both storage folders. Choose **Restore and finish** or **Save and finish**. If you choose **Set up later**, open **Settings → Data → Storage and restore** in the app when you are ready.

To update, install the new version in the same folder. To uninstall, go to **Windows Settings → Apps → Installed apps**. Uninstalling leaves your settings, profile and sessions in place.

To use the ZIP, extract the entire archive and open `TimelineDeck.exe`. It uses the same user settings as the installed version.

## Upgrading from previous versions

In α6, each existing column opens as one tile in its own column. Its order, width, account and filters carry over.

- On upgrade from α5.1 or earlier, each existing account gets a one-time copy of the saved searches. You can then edit each copy separately. Accounts added later start without these copies.
- Notifications refresh when the unread count rises, even if the previous interval was zero. Mentions and other tile types retain their own settings.
- Intervals in minutes are converted to seconds. Disabled tiles stay disabled. If Home had both automatic display of new posts and periodic refresh enabled, the shorter interval is used.

## Storage and restore

The settings file always lives at **`%APPDATA%\TimelineDeck\deck.json`**. In **Settings → Data**, you can open its folder and export your settings to JSON.

When upgrading from α3.1 or earlier, quit the old app and install the new one in the same location. If the new settings file is missing, the first launch imports `%APPDATA%\My TweetDeck\deck.json`. Keep the old folder because your profile and sessions still use it.

| Data | Location |
| --- | --- |
| Decks, tiles, account names and IDs, searches, appearance, snoozed topics and storage paths | `deck.json` |
| Paths to browser executables selected with **Browse…** | `browsers.json` next to `deck.json` |
| Open decks, displays, work areas, window positions, sizes and maximized states | `window.json` in the profile folder |
| App profile and extensions | Folder specified by `storage.profile` |
| Cookies, site data and cache for each account | Folder specified by `storage.session` |

Both folders default to `%APPDATA%\TimelineDeck`. At startup TimelineDeck applies these paths to [Electron’s userData and sessionData](https://www.electronjs.org/docs/latest/api/app#appgetpathname). Choose trusted, writable folders dedicated to this data outside the installation folder.

**Restoring a backup.** Review the JSON before applying it. If the file contains paths, check them before saving on another PC. Older exports use your current storage paths. When replacing existing settings, TimelineDeck creates `deck.json.<timestamp>.bak` in the same folder. Restoring from within the app restarts it after saving.

The export includes browser preferences but omits executable paths. If the selected browser is unavailable on the new PC, links open in the Windows default browser. Use **Browse…** to locate the executable again.

**The JSON contains neither cookies nor extension files.** Changing a path leaves the original files in place. To reuse sessions, pair the settings with the original storage folders. On Windows and Linux, cookies are encrypted for your user account and cannot be read on another PC. With a new folder or a different PC, sign in to X again. Removing an account clears its tiles, saved searches and sign-in data in TimelineDeck.
