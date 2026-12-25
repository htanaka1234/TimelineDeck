# Using TimelineDeck

[日本語](usage.md) · **English** · [Installation](../README.en.md) · [Updates and restore](maintenance.en.md)

[Decks](#use-multiple-decks) · [Accounts](#switch-accounts-in-a-deck) · [Tiles](#work-with-tiles) · [Filters](#hide-posts-with-blocked-words) · [Refresh](#new-posts-and-reloading) · [Rate limits](#x-rate-limits-and-refresh-intervals) · [Shortcuts](#keyboard-shortcuts)

## First sign-in

To switch the interface to English, open **設定** (Settings) → **全般** (General) → **言語** (Language) and select **English**.

1. The first launch opens **Demo**. Try searching or rearranging tiles with fictional posts. Demo posts and reactions stay local and disappear when you quit.
2. Select **Sign in to X** at the top right. Move the pointer to the top edge or press **F10** to reveal the toolbar. Sign in on X. If a third-party sign-in provider fails, try your X username or email address.
3. Check the display name, badge, color, browser, snoozed topics, image settings, regions and languages. Choose what to do next.

   | Button                       | Result                                                                                                                                     |
   | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
   | **Finish setup**             | Save the account and close setup.                                                                                                          |
   | **Finish and add a tile**    | Save the account and open **Add tile** with it selected.                                                                                   |
   | **Finish and create a deck** | Save the account and open **Manage decks** with it selected under **Create a deck**. Enter a name and select **Create** for an empty deck. |

Closing the next dialog keeps the registered account. When you add your first account, the demo tiles close. You choose which tiles to add, including Home. Use **Add tile** in the empty deck or sidebar. For another account, select the account name at the bottom of the sidebar, then **Manage accounts → Add X account**.

### Sign in without a security key or passkey

Choose **Other sign-in methods** below the sign-in page. The chooser also opens if TimelineDeck detects alternatives when X asks for a key. If available, **Show more options on X** opens X’s own list. The choices depend on the account and the current step. They can include an authenticator app, SMS or a backup code.

Enter passwords and verification codes on the X page. If no options appear, select **Back to X**. See X Help for [two-factor authentication](https://help.x.com/en/managing-your-account/two-factor-authentication) and [sign-in problems](https://help.x.com/en/managing-your-account/issues-with-login-authentication).

## Use multiple decks

Select the deck name at the top of the sidebar, then **Manage decks**. You can also open **Settings → Manage decks**.

Under **Create a deck**, check the primary account, enter a name and select **Create** to switch to the new deck. The default account is normally preselected. Picking another one here leaves the default and existing decks unchanged.

Each entry shows the primary account’s picture and name and the tile count. Use the pencil next to the deck name to rename it. The up and down arrows also change the order in the sidebar and tray menus. The highlight follows the frontmost deck even while Settings stays open.

| Task                           | Action                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Switch decks in this window    | Select the deck name. The window keeps its position and restores that deck’s size and maximized state.                                                                         |
| View two decks side by side    | Use the separate-window button beside another deck’s name.                                                                                                                     |
| Find an open deck              | Select its name or bring it to the front. Each deck opens in only one window.                                                                                                  |
| Put away one deck              | Press **−** in that window. The other decks stay open.                                                                                                                         |
| Restore the last deck put away | Double-click the tray icon. The last deck you put away returns alongside the ones still open.                                                                                  |
| Close all decks                | Press **×** on any deck. Settings and drafts remain available.                                                                                                                 |
| Restore the group              | Double-click the tray icon. Only the decks visible when you pressed **×** return.                                                                                              |
| Open one deck or Settings      | Right-click the tray icon and choose a deck name or **Settings**.                                                                                                              |
| Quit TimelineDeck              | Use the power button at the bottom right of the sidebar, **Ctrl + Q**, or **Quit TimelineDeck** in the tray menu. Hover over the icon-only sidebar to reveal the power button. |

For example, put away Hobbies with **−**, then press **×** in Work. If Work and Personal were open together, double-clicking the tray icon restores those two. If you put away the last remaining deck with **−**, only that deck returns.

Closing a deck with **−** or **×** stops automatic fetching. Pages kept in memory freeze after three seconds out of view. The countdown continues while the page is frozen. Tile settings stay saved.

| When you close the deck                                                           | When you reopen it                                                                                                             |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Auto refresh is on and time remains                                               | Reopen before the countdown ends to return to the same page and scroll position. The countdown includes the time spent closed. |
| Auto refresh is off, the tile is Notifications, or the countdown has reached zero | The page is discarded on close and loads fresh when you reopen the deck.                                                       |

If you close a deck when a tile has 30 seconds remaining and reopen it 10 seconds later, about 20 seconds remain. After all 30 seconds pass, or when you quit the app, TimelineDeck releases the page.

**Always on top**, sidebar width and sidebar pinning are saved for each deck. When upgrading from shared settings, every existing deck keeps them.

Compose and search windows appear above the deck that opened them. Each deck can have its own draft and search results. Switching or closing a deck closes search. An unfinished post returns above its deck when you reopen it. Quitting discards drafts.

The app shares one Settings window. Adding or editing a tile affects the deck that opened the dialog.

## Make room for tiles

You can narrow the window to the width of its first column plus the visible portion of the sidebar. When switching decks, the window grows if its saved width cannot fit that column. As space narrows, the title bar switches to icons and then moves search to a second row.

**Window controls.** Double-click a blank area of the deck’s title bar to maximize or restore the window, even with the toolbar hidden. The search field and buttons retain their usual actions.

With **Snap windows** enabled in Windows, drag a blank part of the title bar to the top of the screen to maximize the deck. Drag it to either side or a corner to tile it. If the deck extends offscreen or overlaps the taskbar after a move or resize, it moves back into the work area and shrinks only if needed.

When a deck loses focus, it keeps the selected tile but hides the outline and the sidebar highlight. This also applies when **Always on top** keeps the deck visible.

Scroll vertically with the mouse wheel to select a tile. On Windows and macOS, scrolling brings the deck forward only when other windows cover at least half of that tile. Automatic refreshes leave the deck in the background.

**Settings → General → Activate on timeline scroll** is on by default. Turn it off to scroll without changing keyboard focus or the selected tile. Changes apply immediately to every deck.

On Windows, if the deck is unfocused and other windows cover at least half of a tile, the first left click on its page focuses the deck and selects the tile. If more than half is visible, the first click opens the post or link. The title bar, sidebar, tile controls and both timeline jump buttons work on the first click.

When the deck has focus, clicks reach X even if another pinned app such as Task Manager stays above it. If Windows prevents the wheel from transferring focus, use the first left click to focus the deck.

**Multiple displays.** Each deck remembers its last display and work area. When displays move or scaling changes, the deck adjusts to the same display if it is still available. If you disconnect it, the deck fits the remaining desktop.

TimelineDeck saves normal window bounds separately from the maximized state. Even after restarting maximized, **Restore window** returns to the previous position and size. Dragging the maximized title bar restores the window under the pointer. At startup, a window outside the visible desktop moves back into view and shrinks if necessary.

On Windows the maximized title bar is opaque, with the search box and buttons always visible. **Restore window** replaces **Maximize** and the pin is disabled. Restoring the window brings back the transparent background and previous pin setting.

Select the deck name at the top of the sidebar and turn on **Always on top** to keep that deck above other apps. Settings, Compose and advanced search open in separate windows above timelines. Move them aside to keep reading and scrolling. Adding an account from Settings opens sign-in and account setup above Settings. You can close Settings and finish adding the account.

- **Toolbar.** Pin it to keep it visible at normal window size. Unpinned, it hides about three seconds after launch. Move to the top edge or press **F10** to reveal it immediately. It hides about 0.16 seconds after you leave, stays a little longer after typing and remains visible during input method composition. Drag the top edge to move the window even when controls are hidden. Tile positions and heights stay fixed.
- **Context menu.** The toolbar also appears while a right-click menu is open. A left click outside the menu in TimelineDeck dismisses it. Click again to interact with the post or button underneath.
- **Tile titles.** Pause near the top of a tile for about 0.5 seconds to show all title bars. Right-click during that delay to open the first post’s menu without the titles getting in the way. Move sideways between titles to keep them open. They hide together when you move back to posts. When the toolbar is hidden, aim a little below the window’s top edge.
- **Scrollbars.** Scroll or move near a tile’s right edge or the window’s bottom edge to reveal the bars. For horizontal movement, drag the thumb, use the wheel over the horizontal bar or swipe sideways on a touchpad.

### Change the sidebar width

Use the double arrow at the top to switch between wide and icon-only modes. Width and pinning are independent. Both apply across decks and persist between launches.

- **Icons only.** Icons stay visible along the left edge regardless of the pin. Hover to expand over the tiles without moving them. Move away to collapse.
- **Wide.** Pin the sidebar at the top to keep it open. Unpin to hide it automatically. Hover over the thick left edge to reopen it. Clicking empty space inside leaves it open. Move back within about 0.32 seconds to keep using it.
- **F9** temporarily expands or collapses icon-only mode. In wide mode it switches between pinned and hidden.

**Reload all** sits below the deck name. A muted blue-gray background marks the selected tile in the sidebar. Hover over a tile in the sidebar or focus it with the keyboard to show its controls. You can reload a tile, open its settings, resume disabled refresh, or use **Go back** and **Open externally** when viewing another page.

### Switch accounts in a deck

Select the account name or picture at the bottom of the sidebar.

- Select an account to make it the primary account for this deck. It applies to the next new post, title bar search and tile. Existing tiles and drafts keep their accounts.
- Use the gear beside an account to edit its name, badge, color, browser, tile defaults, and saved searches without changing the primary account. You can also remove the account here. Changes apply wherever this account is used.
- **Manage accounts** opens **Settings → Accounts**. Choose **Add X account** to register another one.

**Default account** in **Settings → Accounts** applies to new decks. Existing decks keep their primary accounts. When importing older settings, each deck inherits the previous primary account.

The editor has **Profile**, **Tile defaults** and **Saved searches** tabs. Changes save immediately. Press **Enter** or leave the field to save a name. The arrow at the top left returns to the list of accounts.

With multiple accounts, a small account picture appears at the bottom right of each tile type icon in the sidebar and tile title bar. If X cannot supply a picture, you see the badge or display initial.

### Choose a browser per account

Select **Settings → Links and downloads → External browser app** to choose a browser detected on Windows. If yours is missing, use **Browse…** and select its `.exe` file.

To override the choice, open **Settings → Accounts → Edit** and select a browser under **External browser app**. You can also use **Browse…** here.

| Browser choice in the account | Where links open                                                        |
| ----------------------------- | ----------------------------------------------------------------------- |
| Default (Links settings)      | The browser selected under Links and downloads, including later changes |
| System default                | The Windows default browser                                             |
| Browser or file name          | The browser selected from the list or with **Browse…**                  |
| Edge · profile name           | The specified Edge profile                                              |

Links, posts, images and web searches use the account for the tile or search results. Browser tiles share the source account’s sign-in session. Links leave other accounts’ tiles unchanged. Tiles added manually or created in earlier versions share a separate session. External browsers use their own sign-in sessions.

### Manage saved searches

1. Select **Advanced and saved searches** to the left of **Search** in the title bar.
2. If you have multiple accounts, choose one at the bottom left. Switching accounts reruns the current search under that account. The deck’s primary account stays the same.
3. Enter keywords, choose **Latest** or **Top** and search. **Save search** stores the query without adding a tile. **Add as tile** also saves it.
4. Clear the search box to list that account’s saved searches. Type to narrow the list.

You can also add, edit and remove queries in the account editor under **Settings → Accounts**. Changes take effect immediately and leave existing search tiles intact. TimelineDeck stores up to 100 searches per account on this device.

## Work with tiles

Each timeline occupies a tile. New tiles open in their own column on the right. To add one below an existing tile, select **Add tile → More options → Placement**.

### Arrange tiles in rows and columns

- **In the deck**, hover near the top of a tile to reveal its title bar. Drag the bar to the upper or lower half of the destination tile and release at the horizontal blue line to stack the tiles. Drop near a column boundary or an outside edge at the vertical blue line to insert a new column there.
- **In the sidebar**, drag over the left half of an entry to see a vertical line along the left edge of the whole group. Drop there to insert at the top of the column. The right edge marks the bottom. A horizontal line between two entries in a group inserts the tile there. A horizontal line in the wider gap between groups creates a new column.
- **Numbering** runs from top to bottom in each column, starting on the left. Hold **Ctrl** to highlight the selected tile’s outline and its sidebar row in bright blue. Matching numbers appear in the upper-right corner of each tile and in the sidebar while you hold the key. In the narrow sidebar, numbers temporarily replace the tile icons.

### Adjust column widths and tile heights

Tiles in a column share its width. In the sidebar, click **Equalize column widths** next to **Reload all tiles** to reset every tile in the current deck to automatic width.

Under **Tile settings**, the default **%** unit divides the space left after locked heights and adjusts to the window. You can also drag the divider between two tiles.

- Double-click a divider to give the two adjoining unlocked tiles equal heights.
- Click **Equalize unlocked tile heights** to the right of **Equalize column widths** to distribute space equally among unlocked tiles in each column.
- Choose **px** or click the pin in a tile’s title bar to lock its height. Only a direct divider drag or an explicit setting can change a locked height. Click the pin again to unlock it.
- A single tile fills its column and hides the pin. Stacking tiles again restores the saved height setting.
- Each tile needs at least 96 px. If a stack is taller than the window, use the scrollbar on its right edge or navigate by keyboard.

### Tile controls

| Task                              | How                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Switch decks                      | Select the deck name at the top of the sidebar. Use **Manage decks** in that menu to create, reorder, rename or remove decks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Add a tile                        | In the sidebar, choose **Add tile** and select Home, Notifications, Mentions, Lists, Bookmarks or Messages. The tile uses the deck’s primary account.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Specify a type or account         | **Add tile → More options** lets you choose another account, a list ID, a search, a profile, likes, media, communities, trending topics, scheduled posts or an X URL.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Add a URL                         | Drop a browser address or a Windows `.url` shortcut. Legacy twitter.com links also work.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Search                            | Enter keywords or an X URL in the toolbar and select **Search** or press **Enter**. Results appear on the right. Another search replaces them. Close with **×** or **Esc**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Advanced and saved searches       | Use the sliders to the left of **Search** to switch accounts, choose an order or save queries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Close a tile                      | Click **×** at the right end of the tile’s title bar to remove the tile from the deck. Select **Undo** at the bottom of the window within about 8 seconds to put it back at the same position and height. On title bars that hide automatically, **×** stays dimmed and disabled for about half a second each time the bar appears. Wait for it to return to its normal color before clicking.                                                                                                                                                                                                                                                                                                                          |
| Edit a tile                       | The sliders at the right of the tile title open settings for its name, account, base URL, column width, height, X sidebar, composer, page header, reposts, refresh interval, images, word rules, regions and languages.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Resize                            | Drag just to the right of a boundary. The column on the left takes a fixed width of 300–1600 px. Release to save or press **Esc** to cancel. Other fixed widths stay unchanged. Automatic columns share the remaining space. To reset, choose **Tile settings → Column width (px) → Auto** and apply.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Duplicate                         | **Duplicate tile** in tile settings creates a copy in a new column on the far right using the values in the editor. The two tiles can then be edited independently.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Reorder or scroll                 | Drag a tile’s title bar or its sidebar entry. Release at the blue insertion line or press **Esc** to cancel. Use the wheel over the title bar to scroll sideways.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| View a list                       | Opening a list displays its name in the tile and sidebar. A custom tile name takes precedence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Post                              | Select **Compose** to the right of search. Check the account, then use the X post button or **Ctrl + Enter**. Attach images or schedule a post in the X composer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Tile menu                         | Right-click a tile in the sidebar or its title bar to reload it, start or stop auto refresh, open its settings, duplicate it to the right, move it to another deck or close it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Deck menu                         | Right-click a deck in the deck list to open it in a new window, keep it on top, rename it or manage decks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Use selected text                 | Select text and right-click it. **Copy**, **Search X**, **Search the web**, **Add search tile** and **Add to blocked words…** come first. **Search X** uses the tile account. **Search the web** opens Google results where your links open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Copy a post                       | Right-click a post and choose **Copy post link** or **Copy post text** for all visible body text. Links also offer **Copy link**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Copy or save an image             | Right-click an image on X for **Copy image**, **Save image…** and **Copy image link**. Photos attached to posts are copied and saved at their original size. In browser tiles this also works for images on the current page.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Look up the author                | Right-click a post and choose **Search posts from @author** or **Open @author in a tile**. The tile opens to the right of the current one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Text field menu                   | Text fields in the app and on X offer **Cut**, **Copy**, **Paste** and **Select all**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Choose what to open               | Right-click anywhere in a post and choose **Open post**. Links and images also offer **Open link** and **Open image**, respectively. Each opens right away in the place chosen under **Settings → Links and downloads → Open links in**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Open it somewhere else            | Use **Open in**. If there are several things to open, choose **Post**, **Link**, **Image** or **Web search** first. The menu lists the choice you do not normally use first, then **New tile**. **External browser** opens the page outside the app. **Browser tile** looks only at tiles for the source account. It uses the green tile, then this deck's blue tile if there is no green tile. If neither exists, it creates a tile. **New tile** adds a tile to the right of the current one. To add a tile to another deck, choose its name below the separator.                                                                                                                                                     |
| Browser tile menu                 | Right-click an empty part of the page for **Back**, **Reload**, **Copy page link** and **Open in external browser**. The external browser can be [chosen per account](#choose-a-browser-per-account).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Choose the browser tile for links | Click the dot in a browser tile's title bar to cycle through three levels. An outlined dot is normal, blue opens this deck's links, and green opens links from every deck. Each account can have one blue tile per deck and one green tile across all decks. The last tile you select keeps the colour. While a green tile exists, blue tiles for the same account act and look normal. A regular click follows **Open links in**. If you chose **Browser tile** and neither colour is available, a link opens a new blue tile. Choosing **Browser tile** from the context menu respects tile priority even when the external browser is the default. Shift-clicking or choosing a deck by name bypasses tile priority. |

Notifications and Mentions open at the first notification. TimelineDeck stops correcting the initial scroll position when you start scrolling, clicking or otherwise interacting with the tile.

**Settings → Appearance** has two size controls.

- **Page zoom** scales the entire X page, including names, text, images and buttons in every deck and in search results. Choose 50–200% in steps of 5%. **Reset zoom** restores 100%.
- **Text size** sets tile titles and post text to 12–24 px. Page zoom also affects post text. Use **Reset** for the default.
- **Font** changes the typeface on X pages in tiles and search results. Tile titles, the toolbar and settings keep their original font. Choose **Gothic**, **Mincho** or **Monospace**, then pick an installed font. TimelineDeck remembers your choice for each style. Choose **Site default** to restore the site's font.

**Widen post text** is on by default. Post text, quotes, link cards, images, videos, action rows and notification text extend under the avatar. Automatic columns can be 48 px narrower. The last post in a thread uses the full width. Earlier posts use half the usual indent, and the line connecting posts moves left. Turning this off restores the original indent and minimum width. Fixed widths stay unchanged.

**Hide ads in timelines and replies** is off by default. When enabled, it hides posts identified by X’s ad labels. Some ads may remain depending on X’s layout and language.

**Settings → Tile defaults → Display** sets the width, X sidebar, inline Home composer and page header. Only the width applies to web tiles. **Inline home composer** appears only for Home. **X page header** is available except for URL and Scheduled tiles. Turning it off hides the Home tabs and X’s control for adding a timeline. TimelineDeck’s tile title bar is independent.

### Try lightweight timelines in Electron and Air

Turn on **Settings → Refresh and network → Lightweight timelines (experimental)**. The switch is off by default. Changes are saved and apply to open decks.

Within a deck, Home, search and bookmark tiles share an X page when the account, URL, Home tab and refresh interval match. Each tile keeps its own scroll position, language filters, word rules and repost settings. Tiles that filter or show regions keep the standard X view.

The shared X page reloads once per refresh interval. Turn off auto refresh to stop automatic reloads. Updates from X itself still appear. While a reload is in progress, tiles keep their previous posts and ignore additional reload requests. Automatic reloads pause when all matching tiles are hidden, when the computer is idle or when a rate limit blocks requests. Text view does not switch Home tabs automatically. Select **Use X view** if posts from your selected tab do not appear.

The text view shows posts currently loaded on the X page. Select a post to open its details in X with that tile’s account, view media, reply or quote. Select **Use X view** to browse older posts or check sign-in for one tile. Turn off the setting to restore X views for all tiles.

### Choose a Home tab and control reposts

Under **Tile settings → Home timeline**, select **For you** (default) or **Following**, then **Apply**. Duplicate Home for the same account to view both tabs side by side. TimelineDeck selects the chosen tab whenever the tile opens, including when the X page header is hidden.

Turn off **Show reposts** to hide ordinary reposts in that tile. Quote posts remain visible. Tab selection and repost detection support X in Japanese and English.

### Shrink or blur attachments

**Tile settings → Attached images** has two independent switches. A tile follows its account until you override it. Both defaults under Tile defaults are off.

- **Shrink images** places compact images, videos and link previews below the post text. A single image is centered at about half the text width.
- Multiple images share one horizontal row. With four or more, you see three and part of the next one. Use **Shift + wheel** over the images, swipe horizontally on a touchpad or drag the scrollbar below the row.
- Use the arrows to scroll one thumbnail at a time. An arrow appears only if you can scroll in that direction. Both disappear when all the thumbnails fit. If the media viewer is enabled, the enlarge button appears in the upper-right corner of each thumbnail.
- **Blur images** blurs thumbnails. Open an image to see it clearly. You can combine blur with shrinking.

### Find and change settings

Type a word such as “font” or “download” in the search field at the top left of **Settings** to list matching items. Select one to jump to it.

- Changes save immediately. Numbers and names save when you press **Enter** or leave the field. A number outside the allowed range shows the reason and returns to the previous value.
- Only **Tile settings** waits for **Apply**. Closing it with unsaved changes asks whether to discard them.
- **Reset this page to defaults** restores every item on the page. Select **Undo** in the message that follows to take it back.
- Pressing the gear while Settings is open keeps the current page.

### How defaults work

Set global defaults in **Settings → Tile defaults**. New accounts inherit global defaults and new tiles inherit their account’s defaults. Changes reach all tiles that follow those defaults, including tiles in closed decks.

When you change something in **Settings → Accounts → Edit → Tile defaults** or in **Tile settings**, only that section gets its own value. **Changed for this account** or **Changed for this tile** appears beside its heading. For example, after changing the width, **Auto refresh** still follows the inherited setting. Snoozes apply to the whole account. Account changes save immediately. Choose **Apply** to save tile changes.

In **Settings → Accounts → Edit → Tile defaults**, choose **Apply images and filters to all tiles for this account** to reset both sections in that account’s tiles across decks. Select **Undo** in the message that follows to take it back. Other accounts, word selections, widths and refresh intervals stay unchanged.

Select **Reset** to follow the inherited settings again. **Undo** brings back the previous value until you close the window. Sections you have not changed show **Using global defaults** or **Using account defaults**.

Older tiles keep saved settings such as width and refresh interval as changed sections. Select **Reset** to follow defaults. Sections whose **Override** switch was off in an earlier version follow the inherited settings.

### Hide posts with blocked words

From **Tile settings**, **Add blocked word** and **Add allowed word** take you to the corresponding field in Settings. The saved word is enabled for that tile. You can also select text, right-click it and choose **Add to blocked words…**.

1. Go to **Settings → Filters → Add blocked word**.
2. Enter the text to hide under **Word**, such as `giveaway`. It matches posts that contain exactly that text. Symbols are treated as ordinary characters, and spaces at either end are removed. Enable **Ignore case** to include capitalization variants.
3. Change **Search in** if needed.
4. Under **Apply to**, choose **All tiles, including tiles added later** or **Only the tiles you choose**.
5. Enter “Our giveaway starts today” in **Sample text**. Check that “giveaway” is highlighted, then select **Save**. Sample text is discarded.

A match with any enabled word hides the entire post. You can also change the choice for one tile under **Tile settings**. An unfinished word stays while you visit other pages, until you close Settings.

| Search in            | Searched text                                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Post text (default)  | The text of the post and of quoted posts                                                                                                                                   |
| All text on the post | Also account names, @usernames, labels such as “reposted”, reply targets and link cards. Post times, action buttons and their counts, and image descriptions are excluded. |

**Apply to all tiles** enables one rule in every tile, including closed decks and tiles you add later. Duplicates inherit the original selections. Words from earlier versions stay enabled only in the tiles you chose.

Editing a rule updates every tile using it. **Disable in all tiles** keeps the rule available. **Delete blocked word** removes the rule and its selections.

#### Use regular expressions

To cover several words or varying numbers with one rule, open **Advanced** and enable **Use a regular expression**. For example, `giveaway|first [0-9]+ people` matches both “giveaway” and “first 100 people”. Omit surrounding `/` characters.

Words saved in earlier versions keep matching as before. Those that contain regular expression syntax are labeled **Regex** in the list.

Patterns use [RE2JS syntax](https://github.com/le0pard/re2js). Lookahead, lookbehind and backreferences are unsupported.

### Prioritize posts with allowed words

Use **Settings → Filters → Add allowed word** to register a word and choose its tiles in the same way.

| Match in the searched text                         | Result                                                               |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| An allowed word with **Override blocked words** on | Show the post regardless of every filter, including blocked words.   |
| A blocked word                                     | Hide the post, even if another allowed word also matches.            |
| Only another allowed word                          | Show the post regardless of ad, repost, region and language filters. |
| Neither                                            | Apply the usual filters.                                             |

For example, allow “service resumed” in a tile that hides reposts to keep matching transit updates visible. To also keep posts that match a blocked word, enable **Override blocked words** when you save the allowed word. It is off by default. Rules apply to posts X has delivered.

### Filter by country, region and language

Select **Timeline**, **Quotes** or **Replies**. Check the entries you want under **Countries and regions** and **Post languages**. Search by Japanese or English name, country code or language code. **Clear selection** clears that group.

Regions and languages are independent. Within either group, an empty Timeline selection allows every option for Quotes and Replies. When you select entries for Timeline, only that subset remains available. Narrowing it removes any selections outside the new range. Leaving a group empty for Quotes or Replies inherits the Timeline choice.

For example, select Japan and the United States for Timeline and leave languages empty. You can then choose Japan and Japanese for Quotes, and the United States and English for Replies. Ordinary posts from both countries can appear in any language.

Quotes use the quoting author’s region and the language of their own text. A failed match hides the whole post. Replies use the replying author and reply text. A reply containing a quote must satisfy both sets of conditions. Select **Unknown** to keep posts with missing data, such as an image-only post with no detected language.

These controls are in **Settings → Tile defaults**, the account editor in **Settings → Accounts**, and **Tile settings**. They [inherit defaults like attached images](#how-defaults-work). Bulk changes cover the region label and both region and language filters together.

**Show author country or region** adds the location near the timestamp where available. It works even without filters.

Ad and language filters run while the tile is visible. At startup, a tile with region filters waits up to 15 seconds for the first eligible post. If checks take longer, a status message appears while they continue. During refresh the previous view stays visible while TimelineDeck checks the first post.

- Region display and filtering load X’s **About this account** pages one at a time using the visible tile’s account. Results are cached temporarily in memory per sign-in. Initial lookups and rate-limited requests can take longer.
- The label is the country or region estimated and published by X. If X supplies only a region, the filter matches that region. It cannot identify a specific country within it or the author’s current location. See [X Help on country settings](https://help.x.com/en/managing-your-account/how-to-change-country-settings).
- Language comes from the label X assigns to each post. It can vary between posts by the same person. Language-only filtering needs no location lookups.

### Snooze topics in Home

Choose **Settings → Tile defaults → Default snoozed topics**. Changes immediately apply to accounts following the defaults. Initially no topics are selected.

To choose topics for one account, change them in **Account setup** after sign-in or in **Settings → Accounts → Edit → Tile defaults**. Select **Reset** to follow the global selection.

Snoozes affect X’s **For you** feed and carry over to other devices using the account.

While the relevant Home tile is visible, TimelineDeck checks X settings in a temporary page using the same session. It renews only selected snoozes that have expired. It checks when settings change, about every 15 minutes and near expiry for snoozes it set. If a snooze expires while paused, the next check runs when the tile becomes visible again. Unchecking a topic stops renewal. Its current snooze lasts until X expires it.

### Preview a profile

Hover over the author’s picture or name on a post or a quoted post, or over an `@username` link in the post text or reply header. In narrow tiles, if X does not show its own profile card, TimelineDeck shows a compact card after about 650 ms. Move the pointer away or press **Esc** to close it.

The compact card shows a spinner while it loads the linked X profile using the tile’s signed-in account. It shows the bio and following and follower counts when available. The button appears as soon as the card can verify the follow status, even if the counts are still loading.

If the profile does not load within 12 seconds and the card is still open, TimelineDeck retries once. If X limits profile requests, the card reports that it could not verify the status and skips the retry.

When the card can verify the follow status, select **Follow** to follow that person with the tile’s account. To unfollow, hover over **Following** and select **Unfollow**. Check the handle, then select **Unfollow** or **Cancel**.

TimelineDeck reuses profile details in memory for five minutes, separately for each login. When you use a cached card, TimelineDeck checks the current status on X before it changes anything.

### Return to a previous timeline start

A thin blue-gray outline identifies the tile that receives keyboard shortcuts. Click a tile or press **Ctrl + 1–9** to select it. By default, scrolling vertically over a tile also selects it.

When a new post takes the top spot, the tile saves the previous start. After the first save, the next start must be at least one tile height away from the last saved start. The fourth save drops the oldest entry. This applies to automatic refreshes, scrolling with the wheel and clicking **Show posts**.

- Press **Ctrl + Shift + ↓** or click **⌄** at the bottom center to return to the nearest start below your current position.
- Press **Ctrl + Shift + ↑** or click **⌃** at the top center to move to the nearest start above your current position.
- Press **Home** to go straight to the latest start.

Hovering on or just beside the upper jump button keeps the tile title bar hidden. To reveal the title bar, hover near the top edge farther to the left or right.

Buttons appear only in directions with a destination. Each jump is instant. History stays in memory across reloads of the same tile and clears when the app releases its page or quits.

### New posts and reloading

**Notifications** refresh when the unread badge for the same account increases. The first count sets the baseline. Repeated or lower counts do not trigger an update. The interval control is disabled and the tile has no countdown bar or start button. If reading or inactivity pauses refresh, the update waits until it can resume.

When the first notification becomes visible, TimelineDeck marks notifications as read on X. Hidden tiles and replacement pages still loading in the background skip this step.

Other X tiles and web tiles refresh every 60 seconds by default.

- Set the interval in **Settings → Tile defaults → Auto refresh**. Web tiles reload the current page.
- For an existing tile, choose 5–86400 seconds under **Tile settings**. Turn off **Refresh automatically** to stop it.
- The countdown shows the time to the next refresh. Hover over the pause icon beside the title to see why a tile is paused. When automatic refresh is off, press the play button in the tile title bar or sidebar to enable it at the default interval, or 60 seconds if the default is off.

**Temporary pauses** let the countdown continue to five seconds remaining. If fewer than five seconds were left, the clock holds there. Automatic fetching stops while paused. Posts already received may appear immediately on resume. [Closing a deck](#use-multiple-decks) allows the countdown to reach zero and releases the page.

**Inactivity.** Set **Pause automatic refresh after inactivity (minutes)** in **Settings → Refresh and network → Timeline auto refresh**. The default is 60 minutes. Zero disables this pause.

When the PC has received no mouse or keyboard input for that long, all tiles pause. Moving the mouse or pressing a key, even in another app, clears this pause within about a second. Other reasons to pause, such as a locked screen or reading older posts, remain in effect until resolved.

**Hidden tiles.** Automatic updates pause when a tile scrolls completely out of view or opaque windows cover the entire tile on Windows. After three seconds out of view, the page freezes even if a video is playing. Tiles stay awake while you edit a post. As soon as any part becomes visible, the page resumes without reloading.

Minimizing or hiding a window, locking the screen, turning off the display, and sleep also suspend tiles. While the whole deck is out of view, TimelineDeck blocks new timeline requests to the relevant X URLs. Requests already underway and posts being sent can finish. Automatic updates resume when all pause conditions clear.

All windows share each account’s sign-in session. When adjusting intervals for a rate limit, TimelineDeck groups tiles sharing that limit across windows. Minimized decks leave the calculation.

**Home** starts fetching from the initial position when the tile opens. If the X Home link is missing or selecting it fails to start a request, TimelineDeck tries a wheel gesture.

At the top of Home, a list or a **Latest** search, new posts appear at the top of the tile. While following new posts, TimelineDeck hides the intermediate “Show posts” prompt and keeps the previous view on screen until the new posts and their positions settle.

If a Latest search fails to start a request, the next scheduled refresh also tries selecting the Latest tab. For Latest searches and individual lists, two consecutive attempts without a request trigger a background page reload at the next interval. A successful request with zero new posts keeps incremental refresh active.

- Hover over a tile to defer showing new posts. Move away to follow the top again. Highlighted text can stay selected. A context menu holds only that tile until dismissed. If you scroll down to read older posts, return to the top to resume following.
- Typing in a tile or opening advanced search pauses automatic refresh in that deck. Tiles off screen or away from their original page also pause.
- Writing in a separate Compose window lets visible timelines keep updating.

Other tiles use a full reload for automatic refresh. Double-click a tile title or press **F5** for a manual reload in any tile.

For a full reload, the existing page stays visible while another page opens in the background using the same account. TimelineDeck waits for the download and for posts or an empty list to render. It defers the switch while the pointer is over the tile. If a pending request inserts posts above the one you are reading, scroll compensation keeps that post at the same height. You can still scroll manually. If loading fails or the page is not ready within 45 seconds, the original stays in place.

A 3 px bar at the top of each tile and an underline in the sidebar show time remaining. The bar moves to the bottom edge of the tile title when visible. While an automatic refresh fetches and draws new posts, or a page is loading, a short segment sweeps from left to right. The next countdown starts after the new view appears. If your system is set to reduce motion, a solid line appears instead. A faint line stays at zero while a refresh is pending but has not started.

### X rate limits and refresh intervals

Look below the sidebar account to see the primary account’s remaining requests and time until reset.

Read the wide bar from left to right, or the icon-only ring clockwise from the top. Gray marks the reserve for manual use. The pale band shows the range available to automatic refreshes. Compare the end of the fill with the two ticks for time left until reset.

- The **bold tick** spans the full X quota. If the fill falls short of it, you may run out of requests before reset, including the reserve for manual use.
- The **thin tick** spans the automatic refresh share. If the fill ends between the ticks, automatic refreshes may run out of requests before reset even though the full quota is on pace.

For example, reserving 50% of a limit of 50 leaves 25 requests for automatic refreshes. Halfway through the period, the bold tick sits at 50% and the thin tick at 75%. If X reports 26 left, the fill ends between the ticks. Hover over the row in the wide sidebar to see **1 / 25** and the minutes and seconds left.

After startup, TimelineDeck measures the first period for each endpoint from the moment it first sees the reset time. It then uses the previous reset time as the starting point. If the computer sleeps through several periods, the last known reset time can make the fraction of time left look smaller than it is.

At 0% or 100% reserve, only the bold tick appears. Limits without data and limits past their reset time stay hidden until another response. A known remaining count of zero is shown.

When X supplies a limit, remaining count and reset time, TimelineDeck adjusts tiles using the same account and request type together. For example, low search capacity leaves lists with a separate limit unaffected.

Click a rate limit bar or ring in the sidebar to open **Settings → Refresh and network → Timeline auto refresh**.

Under **Rate limit reserve (%)**, choose a whole percentage from 0 to 100 for manual operations. Changes apply across decks immediately. The default is **50%**. Zero sets no reserve. At 100%, automatic refresh stops and manual reloads remain available.

The reserve is the X limit times the percentage, rounded up. For a limit of 50, 45 remaining and a 50% reserve, TimelineDeck sets aside 25 and can use up to 20 for automatic updates.

The app estimates one request per automatic refresh. Only when there are too few requests left before reset does it multiply the intervals of active tiles by the same factor. For example, intervals of 60 and 120 seconds become 90 and 180 seconds at a factor of 1.5. When capacity returns, the original intervals resume.

When the automatic allowance runs out, refresh pauses until reset and then resumes tile by tile. Hover over the status icon in the tile title or sidebar for the wait time. X’s own requests and manual reloads also use capacity, so you can still reach a limit.

### Keyboard shortcuts

Open **Settings → Shortcuts** for the full list, or press **?**.

- Click an assigned key, then press a new one to change it. Press **Esc** to cancel.
- Use **+** to assign up to eight keys to an action. Remove them all with **×** to turn the shortcut off.
- If another action already uses the key, the app asks before moving it.
- Reset one action with the arrow button beside it, or everything with **Reset all**.

Changes apply to every deck immediately and are saved in the settings file. Ctrl, Ctrl + 1–9, Shift + wheel and Esc are fixed. Alt combinations and editing keys such as Ctrl + C and Ctrl + V cannot be assigned. While you are typing, only shortcuts that combine Ctrl with a key such as a letter, or use F1–F24, work.

Use the fullscreen button at the top of the sidebar or press **F11** to toggle fullscreen for the current deck.

The defaults are:

| Keys                         | Action                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------ |
| Ctrl                         | Hold to highlight the selected tile and show numbers on the tiles and in the sidebar       |
| Ctrl + 1–9, Ctrl + ← / →     | Select a numbered tile or the previous / next tile in number order                         |
| Ctrl + Home / End            | Select the first / last tile                                                               |
| Ctrl + Shift + ← / →         | Move the selected tile                                                                     |
| Shift + wheel                | Scroll horizontally through compact images under the pointer, or across the deck elsewhere |
| Home / End, F5, Backspace    | Go to top / bottom, reload, go back                                                        |
| F9, F10                      | Toggle the sidebar, reveal the toolbar                                                     |
| F11                          | Toggle fullscreen                                                                          |
| Ctrl + K, F3                 | Focus the top search box                                                                   |
| Ctrl + N                     | Open Compose                                                                               |
| Ctrl + P, Ctrl + Shift + P   | Switch to the next or previous posting account in Compose                                  |
| Ctrl + Enter                 | Send a post                                                                                |
| Ctrl + Q                     | Save the open deck arrangement and quit                                                    |
| Ctrl + ↑ / ↓                 | Select a post                                                                              |
| Ctrl + Shift + ↑ / ↓         | Jump to the next newer / older timeline start                                              |
| Ctrl + R, Ctrl + B, Ctrl + L | Repost, bookmark, like                                                                     |
| Ctrl + F                     | Like the selected post, or search if no post is selected                                   |
| ?, Esc                       | Open shortcut settings, close                                                              |

These combinations are also assigned by default:

| Action                                                   | Additional keys                                          |
| -------------------------------------------------------- | -------------------------------------------------------- |
| Open Compose, send a post, quit                          | Ctrl + Shift + N, Ctrl + Shift + Enter, Ctrl + Shift + Q |
| Focus the top search box                                 | Ctrl + Shift + K, Ctrl / Shift / Ctrl + Shift + F3       |
| Toggle the sidebar                                       | Ctrl / Shift / Ctrl + Shift + F9                         |
| Reveal the toolbar                                       | Ctrl / Shift / Ctrl + Shift + F10                        |
| Select the first / last tile                             | Ctrl + Shift + Home / End                                |
| Go to top / bottom, reload, go back                      | Shift + Home / End, Shift + F5, Shift + Backspace        |
| Repost, bookmark, like                                   | Ctrl + Shift + R, Ctrl + Shift + B, Ctrl + Shift + L     |
| Like the selected post, or search if no post is selected | Ctrl + Shift + F                                         |

### Posting, media and extensions

In **Settings → General**, enable **Return to the deck’s primary account after posting** to open the next composer with that account, even if you switched accounts to post. With the option off, each deck remembers its last posting account.

**General** also has **Preload composer**. **Appearance** controls media enlargement, save buttons in the viewer and the search button beside timestamps. Use the arrow beside a timestamp to find preceding posts. This search is saved only if you select **Save search**.

Enable **Enlarge photos and videos** and select the expand button at the top right of an attachment. For multiple attachments, use the left and right controls or **← / →** to move through images and videos in order. Moving away from a video pauses it. Close with **×** or **Esc**.

When a quoted post supplies only a video thumbnail, the viewer opens the source post on X in the background to load the video. Playback requires access to that post.

While the viewer is open, tile titles stay hidden even at the top edge. The source tile pauses automatic updates. Other tiles follow their usual conditions. Closing the viewer returns the post to the same height, or restores the previous scroll offset if the post can no longer be found.

Directly accessible images and MP4s can be saved as files. Where the browser supports it, streaming videos and GIFs up to 10 minutes long can be recorded to MP4 during playback. The file size limit is 128 MiB. Formats, provider restrictions and changes to X may affect saving or in-page controls.

**Air** supports Manifest V3 extensions. In **Settings → Extensions**, enter a Chrome Web Store detail URL or a GitHub repository URL, or select **Add from folder** and choose the directory containing `manifest.json`. Review permissions, enable the extension for selected accounts or independent web tiles, then reload the page. Only install trusted extensions. They can read pages and access your session.

Daily updates are optional for store and GitHub installs. Permission changes require confirmation. Choose the release manually if GitHub offers multiple packages. Popups act on the tile whose toolbar button you selected. GoFullPage captures and Image Downloader saves follow your download folder and confirmation settings. Air cannot show Chrome's prompts for additional permissions, so [some extension features are limited](store-extensions.md#lite-の対応範囲) (Japanese). Independent web tiles can show browser-reported block counts when enabled with one blocker.

**Electron** — In **Settings → Extensions**, open the extensions folder and place a separate folder for each extension directly inside it. The app loads them at the next start. You can also choose a ZIP or CRX from a public GitHub release, extract it, review permissions and add it. You can enable extensions per account, check for updates, replace them or remove them.

Only install extensions from trusted sources. They can access X pages and your signed-in session. [Electron limits the available extension APIs](https://www.electronjs.org/docs/latest/api/extensions).

Install GoFullPage or Image Downloader from the Chrome Web Store and enable it in Web tiles. In GoFullPage, select **Download image** in the preview. In Image Downloader, hover over an image and select **Download**. Image Downloader cannot save images whose pixels the page cannot read, including some cross-origin images.

### Downloads from browser tiles and extensions

Browser tiles and Electron’s PNG downloads from GoFullPage and Image Downloader share the system Downloads folder by default. TimelineDeck adds a number to duplicate names, such as `image (1).png`.

In **Settings → Links and downloads → Downloads**, select **Change location** or **Use system default**. Turn on **Ask where to save each file before downloading** to choose a location and filename each time. These preferences stay in the local profile and are excluded from settings exports.

Browser tiles support HTTP and HTTPS downloads. When a page starts a download automatically, or for certain file types such as executables, a save dialog always opens. Check the source and filename, then select **Save** or **Cancel**.

### Turn hardware acceleration on or off

**Settings → General → Use hardware acceleration** controls drawing with the GPU. It is on by default. Turn it off if the display is corrupted, startup is slow or the app is unstable. Changes apply after you quit and reopen the app. Closing the windows may leave the app in the tray, so quit with **Ctrl + Q**.
