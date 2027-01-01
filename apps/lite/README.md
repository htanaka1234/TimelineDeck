# TimelineDeck Air

TimelineDeck Air は、Microsoft Edge WebView2 でページを表示する Windows x64 向けの版です。β2.0.1 のインストーラーは約 8 MB で、Electron 版（約 145 MB）より小さくなっています。インストーラーと ZIP 版があります。

X の公式 Web クライアントを使った測定では、同じ表示モードのメモリ使用量は Electron 版とほぼ同じでした。タイムラインの画面を共有すると、両版とも通常の約半分になりました。[CPU とメモリの比較表](../../docs/performance.md)

## タイムラインの画面共有

「設定」→「全般」→「タイムラインの画面を共有する（試験機能）」で有効にします。初期値はオフです。切り替えるとタイムラインを再読み込みします。

デッキ内で同じアカウントの対応タイルが2枚以上あると、ホーム、リスト、検索、通知、ブックマークを1つの WebView2 にまとめます。同じタイムラインの更新間隔とフィルターは先頭のタイルに合わせ、閲覧位置は個別に保持します。共有をオフにするか、同じタイムラインのタイルがほかになくなると、各タイルの元の設定に戻します。共有中に変更した項目は、変更したタイルに残ります。

共有画面が停止した場合は一度だけ再起動し、各タイルの閲覧位置を復元します。起動できない場合や障害が再発した場合は、タイルごとの個別表示に戻して各タイムラインを先頭から表示します。設定をオフにしてからオンにすると、共有を再試行できます。

共有を始めるときにポストが1件もないタイルは、そのタイルだけを個別表示にし、残りのタイルは共有を続けます。

個別表示で描画プロセスが終了した場合は、影響を受けたタイムラインを先頭から自動で開き直します。同じタイルで30秒以内に再発した場合は、自動での再試行を止めてエラーを表示します。

[保存した公式SPAでの動作確認](../../tests/spa/shared/README.md#air版での実行方法)

## 開発中の性能比較

次の表は、X ではなく小さな試験ページを使った開発中の測定です。X を表示したときの差は[公式 Web クライアントでの比較表](../../docs/performance.md)を参照してください。

Windows x64 でローカルの試験ページを表示し、表示列ごとに毎分12回取得した定常区間を比べました。各60秒、5回の中央値です。CPU 時間は全プロセスの合計、メモリは各区間終了時の合計です。

| 表示列 / 全列 | CPU 時間 ms/分（Electron → Air） | Private Bytes MiB（Electron → Air） |
| --- | ---: | ---: |
| 4 / 4 |                  749.84 → 203.12 |                     326.20 → 208.20 |
| 2 / 4 |                  265.57 → 140.59 |                     325.45 → 207.59 |
| 24 / 24 |              3,484.24 → 2,202.70 |                   1,191.39 → 319.31 |
| 2 / 24 |                  765.53 → 390.62 |                   1,181.03 → 314.96 |

[起動試験](../../docs/lite-start-caption.md)では、保存済みの配置で再起動すると、操作バーが入力を受け付けるまでの中央値は Electron 535 ms、Air 141 ms でした。一方、4列すべての本文が見えるまでには Electron 657 ms、Air 767 ms かかりました（各21回）。

[両版の比較](../../docs/lite-refresh-split.md)は Electron 45.7.0 と Air（WebView2 159.0.4402.78）で行いました。その後に [Electron の更新処理も改善](../../docs/electron-refresh.md)しています。公開版同士や実際の X で同じ差が出るとは限りません。

X の公式 Web クライアントを読み込んで比べる手順は[公式 SPA を使った比較](../../docs/spa-benchmark.md)にあります。

## Windows へのインストール / Install on Windows

`TimelineDeck-Air-Setup-<バージョン>-x64.exe` を実行すると、スタートメニューに TimelineDeck Air が追加されます。起動には Windows App Runtime 1.8（x64）と Microsoft Edge WebView2 Evergreen Runtime が必要です。どちらかが入っていない場合は起動時に案内が表示されます。削除は Windows の「インストールされているアプリ」から行います。

Run `TimelineDeck-Air-Setup-<version>-x64.exe` to add TimelineDeck Air to your Start menu. Air requires Windows App Runtime 1.8 (x64) and Microsoft Edge WebView2 Evergreen Runtime. If either is missing, Windows will guide you at launch. To uninstall Air, open Installed apps in Windows Settings.

## Windows ZIP 版 / Windows ZIP

ZIP を書き込み可能な専用フォルダーにすべて展開し、`Air.exe` を実行します。起動しない場合は `Diagnose-Air.cmd` でエラーを確認できます。Windows App Runtime 1.8（x64）と Microsoft Edge WebView2 Evergreen Runtime が必要です。通常は Electron 版と別の保存先を使います。「設定」→「データ管理」から設定フォルダーを開けます。「バージョン情報」で環境情報のコピー、ライセンスの表示ができます。環境情報に保存先やアカウントは含みません。

通常のインストーラー版と ZIP 版は新版を自動で取得します。サイドバーの「アプリの更新」から「更新して再起動」を押します。[更新手順](../../docs/maintenance.md)を参照してください。ZIP 版を削除するときは Air を終了して展開したフォルダーだけを削除します。設定と閲覧データは残ります。Electron 版のフォルダーや共用ランタイムは削除しません。

Extract the entire ZIP to its own writable folder and run `Air.exe`. If Air fails to start, run `Diagnose-Air.cmd` to see the error. Windows App Runtime 1.8 (x64) and Microsoft Edge WebView2 Evergreen Runtime are required. Open Settings → Data to locate Air settings. About lets you copy version and platform information or view licenses. The copied text excludes accounts and paths.

Standard installer and ZIP builds download updates automatically. Select **App update** in the sidebar, then **Update and restart**. See [Updates and restore](../../docs/maintenance.en.md). To uninstall a ZIP build, quit Air and remove only its extracted folders. This keeps settings and browsing data. Leave Electron and shared runtimes installed.

[ローカル配布試験と制限 / Release tests and limitations](../../docs/lite-l11-release.md)

## Electron 版からの移行 / Import from Electron

通常起動で Air の設定ファイルがない場合、`%APPDATA%\TimelineDeck\deck.json` からデッキ、タイル、アカウント設定、保存済み検索、表示設定をコピーします。`--data-dir=<絶対パス>` で起動した場合は自動で取り込みません。以後はそれぞれの設定を使います。ログイン情報、拡張機能、保存先は移りません。Air で各アカウントにログインしてください。

すでに Air を使っている場合は「設定」→「データ管理」→「保存先と設定の復元」→「Electron 版から引き継ぐ」を選びます。別の場所にある設定は「設定ファイル（JSON）を選択」で指定します。内容と保存先を確認し、「復元して再起動」を押すと、Air は現在の設定をバックアップしてから置き換えます。

When Air has no settings file, it copies your decks, tiles, account settings, saved searches and preferences from `%APPDATA%\TimelineDeck\deck.json` once. Launching with `--data-dir=<absolute path>` skips this automatic import. Sign in again in Air. Extensions and storage paths stay separate.

To replace existing Air settings, open **Settings → Data → Storage and restore → Import from Electron**. For a custom location, use **Choose settings file (JSON)**. Review the preview and paths, then choose **Restore and restart**. Air backs up its previous settings before replacing them.

## タイルのクリックとスクロール / Tile clicks and scrolling

デッキが非アクティブで、ほかのウィンドウが操作対象のタイルを半分以上覆っているときだけ、ページへの最初の左クリックでデッキを手前に出し、タイルを選択します。半分より多く見えている場合は、最初のクリックでリンクを開けます。

「スクロールしたタイルを自動で選ぶ」がオンの場合、縦ホイールでタイルを選択します。デッキを手前に出す条件は左クリックと同じです。どちらの場合もページはスクロールします。

When the deck is inactive and other windows cover at least half of the target tile, the first left click on its page focuses the deck and selects the tile. If more than half is visible, the first click can open a link.

With **Select tile on scroll** enabled, scrolling vertically selects the tile and brings the deck forward under the same conditions. The page scrolls in either case.

## Webタイル / Web tiles

「設定」→「リンクとダウンロード」→「外部ブラウザの種類」の「参照…」で、一覧にないブラウザーの実行ファイル（`.exe`） を登録できます。アカウントごとに別のブラウザーも選べます。「ダウンロード」では Webタイルの保存先と、毎回保存場所を確認するかを指定します。直接保存するとき、同名ファイルには連番を付けます。操作を確認できないダウンロードや実行ファイルは、保存前に確認します。ブラウザーの登録先とダウンロード設定はこの端末に保存し、エクスポートした JSON には含まれません。

Under **Settings → Links and downloads → External browser app**, choose **Browse…** to register a browser executable. You can override the selection per account. Under **Downloads**, choose a folder or ask where to save each file. Direct downloads use numbered names to avoid overwriting files. Air asks before saving executables or downloads without a confirmed user action. Registered paths and download settings stay in this profile and are excluded from the exported JSON file.

「設定」→「リンクとダウンロード」→「リンクを開く場所」で「アプリ内のWebタイル」を選ぶと、X から外部リンクを開くときに、同じアカウントの全デッキ用（緑）、このデッキ用（青）の順にタイルを探します。指定がなければこのデッキ用のタイルを作ります。Shift を押しながら開くと、隣に新しいタイルを作ります。

ポストを右クリックすると、ポスト、リンク、画像、Web 検索結果をすぐに開けます。ほかの開き先は「別の場所で開く」から選びます。リンク、本文、画像のコピー、画像の保存、投稿者のポストの検索、サイドバーのタイルとデッキのメニューもElectron 版と同じです。

Choose **Web tile in this app** under **Open links in** to open external links from X in the account’s global (green) or current deck (blue) tile. Air creates a deck tile if neither exists. Hold Shift to open a new tile next to the source. Right-click a post to open it, a link, an image, or web search results, or use **Open in** to choose another place. Copying links, text and images, saving images, searching the author and the tile and deck menus work as in Electron.

「タイルを追加」から「Webタイル」を選び、アドレス欄に HTTP または HTTPS の URL を入力します。アカウントを指定しない Webタイルは専用の閲覧データを共有します。アカウントを指定するとそのアカウントのセッションを使います。どちらも X 用のスクリプトを注入しません。サイトからの権限要求は拒否します。

Choose **Web tile** when adding a tile and enter an HTTP or HTTPS URL. Web tiles without an account share a dedicated browsing profile. Selecting an account uses its session. Neither mode injects the X scripts. Air denies site permission requests.

「設定」→「拡張機能」で Chrome ウェブストア、GitHub Releases、フォルダーから Manifest V3 の拡張機能を追加できます。「GitHub Releases から追加」には、最新リリースに ZIP または CRX があるリポジトリの URL（`https://github.com/owner/repo`）を入力します。追加した拡張機能は最初はオフです。アカウントごとにオンにできます。「アカウントなしの Webタイル」の設定は対象の全タイルに反映されます。開いているページを再読み込みすると、変更が反映されます。ポップアップのボタンは押したタイルに対して動きます。

Use **Settings → Extensions** to install Manifest V3 extensions from the Chrome Web Store, GitHub Releases or an unpacked folder. For **Install from GitHub Releases**, enter a repository URL (`https://github.com/owner/repo`) whose latest release includes a ZIP or CRX file. New extensions start turned off. Enable them per account or for all **Web tiles without an account** together. Reload open pages to apply the changes. Extension popups act on the tile where you clicked them. Some Chrome features are unavailable in Air.

`node tests/lite/accounts.mjs $lite --addons` で追加、アカウント別の適用、再起動と削除を確認します。`node tests/lite/web.mjs $lite` でローカルの赤と青のページを開き、履歴、窓間移動と[拡張の互換性](../../docs/store-extensions.md#lite-の対応範囲)を検証します。計測方法は [L10 の記録](../../docs/lite-l10-performance.md)を参照してください。

## 画像・動画の保存 / Saving photos and videos

設定で「画像と動画の拡大」をオンにし、「拡大画面に保存ボタンを表示」をオンにします。タイル内の拡大ボタンから保存を選びます。動画の 1 コマは元の解像度の PNG 画像として保存します。保存先を選ぶとエクスプローラーで保存したファイルを選択します。キャンセルした場合は、ボタンが有効になってから再度保存できます。

Turn on **Enlarge photos and videos** and **Save buttons in the media viewer** in Settings. Enlarge the attachment and choose a save button. Video frames are saved as PNG files at the source resolution. Choose a destination to reveal the saved file in Explorer. If you cancel, wait for the button to become available and try again.

`node tests/lite/accounts.mjs $lite --media` は試験用の 2 窓で縮小表示、拡大、取消、PNG の画素と投稿位置、URL と転送中断を確認します。保存先の選択と Explorer の呼び出しは試験用に置き換えます。32 MiB 転送の測定方法は [L09 の記録](../../docs/lite-l09-performance.md)を参照してください。

## 複数のデッキ / Multiple decks

サイドバーや設定のデッキ一覧から「別ウィンドウで開く」を選びます。見出しを別の窓の挿入線までドラッグすると、タイルを移せます。窓の外で離すと、枠の位置に新しいデッキが開きます。Esc で取り消せます。

タイトルバーの最小化ボタン、Windows の最小化ショートカット、閉じるボタンでそのデッキをタスクトレイ（通知領域）に隠します。トレイのアイコンをダブルクリックすると、最後に隠したデッキが戻ります。右クリックすると、デッキ名を選んで個別に開いたり、設定を開いたりできます。「すべてのデッキを隠す」でまとめて隠したデッキは、ダブルクリックでまとめて戻ります。

非表示にしたデッキの下書きはアプリの終了まで残ります。Ctrl + Q または「TimelineDeck Air を終了」で終了すると、次回は前回のデッキの組み合わせで開きます。

複数のデッキから 1 つを閉じた場合、次の更新時刻より前に開き直すと、ページとスクロール位置を保って残り時間から再開します。更新時刻を過ぎた列、自動更新をオフにした列、通知列は開き直すと読み込みます。

Choose **Open in a new window** from the deck list. Drag a tile header to the insertion line in another window or release it outside to create a deck at the preview outline. Press Esc to cancel.

Minimize a deck with the title bar or a Windows shortcut to hide it in the system tray. Closing the deck also hides it. Right-click the tray icon to open a specific deck, open Settings, or hide the group. Double-click the icon to restore the last deck or group you hid. Drafts in hidden windows last until you quit. Press Ctrl + Q or choose **Quit TimelineDeck Air** to exit. The next launch restores the group.

When you close one of several decks and reopen it before the next refresh, each timed column keeps its page, scroll position and remaining time. Overdue columns, columns with automatic refresh off and notification columns reload when reopened.

`node tests/lite/accounts.mjs $lite --windows` は一時プロファイルで窓間移動、取消、収納と再起動を検証します。`--transfer-perf` は [L08 の計測手順](../../docs/lite-l08-performance.md)で 50 回移動します。

## 閲覧と投稿 / Reading and posting

`node tests/lite/accounts.mjs $lite --manual-retry` で、検索中にタイルの更新が失敗しても元の投稿を残し、再試行できることを検証します。

「設定」→「全般」で「投稿画面を裏で開いておく」をオンにすると、開いているデッキごとに投稿画面を準備します。オフに戻しても入力中の画面は閉じません。「設定」→「全般」の言語と「表示」のテーマで「システム」を選ぶと、起動時の Windows 表示言語とアプリの配色を使います。表示言語が日本語以外の場合は英語になります。配色は起動後の変更にも追従します。

In Settings → General, turn on **Keep composer preloaded** to prepare a composer for each open deck. Turning it off keeps open drafts. Under **Settings → General → Language**, **System** uses Japanese if the Windows display language is Japanese at launch and English otherwise. Under **Settings → Appearance → Theme**, **System** follows changes to the Windows app theme.

検索結果の「別窓で開く」は現在の WebView2 を新しい窓に移します。タイルの禁止・許可ワードは検索結果には適用されません。デッキの終了時やアカウント削除時に、その検索窓も閉じます。

Choose **Open in new window** to move search results into a separate window. Tile word rules do not apply to searches. Closing the deck or removing the account closes its search windows.

タイルの設定で表示言語、地域、禁止・許可ワードを選びます。Ctrl + K で検索、Ctrl + N で投稿画面を開きます。投稿画面下部でアカウントを選び、送信先を確認してから Ctrl + Enter で送信します。アカウントの切り替えで投稿ページを作り直すため、本文を入力する前に切り替えてください。補助プロフィールカードでのフォローと解除には Windows の確認画面が出ます。

Choose languages, regions and word rules in tile settings. Press Ctrl + K to search or Ctrl + N to compose. Select the account at the bottom before typing. Switching accounts recreates the page and can discard a draft. Check the account and press Ctrl + Enter to send. Windows asks for confirmation before following or unfollowing from a fallback profile card.

`node tests/lite/accounts.mjs $lite --reading` は一時領域に A と B を登録し、同じ A の 2 列、固定高 180 px、列間移動、リスト名を検証します。試験用の投稿先は `post.invalid` で、すべての要求に WebView2 内で応答します。Ctrl + Enter の後、試験ページで成功時の URL 変更を再現します。`--filter-perf` の測定条件は [L07 の記録](../../docs/lite-l07-performance.md)を参照してください。

[固定 UI の先行表示](../../docs/lite-start-view.md)では、初回も再起動も検索などの操作バーと窓ボタンをネイティブで 1 段に表示する。窓操作はその場で実行し、検索などのクリックは React に引き継ぐ。画面画像は保存しない。[4 枚優先の起動試験](../../docs/lite-start-caption.md)は `node tests/lite/perf/start.mjs $lite --priority --only=lite,electron --fresh=21 --count=21`。初回は新しいブラウザー保存先に検証済みの配置情報を渡す。配置情報もない場合は `--priority` を `--cold` に変更する。T1 は固定 UI の入力受付、T2 は表示中の 4 枚の描画完了。

[Native AOT 化後の CPU と起動の再比較](../../docs/lite-aot-cpu.md)では、新着確認の開始時刻を揃え、更新中の CSS 再解析とレイアウト確認を減らした。起動計測では Electron と Air の React 検出間隔を 15 ms に統一した。

[初回コントローラーの調査と Native AOT 版の実測](../../docs/lite-controller.md)に基づき、Release の発行には Native AOT を使う。通常の `dotnet build` で作った実行ファイルとは異なる。実測に使うのは `publish` 内の Air.exe。

[Electron との起動時間差の内訳](../../docs/lite-gap.md)を測り、WebView2 の設定を DispatcherQueue と並行して準備するようにした。`--startup --frames --timing` で描画計測後にページ内の経過時間も取得できる。

[起動処理の並行化と Electron との比較](../../docs/lite-parallel.md)では、AppWindow の表示準備と WebView2 コントローラーの初期化を重ねた。旧版の実行ファイルを指定すると `--startup --previous-lite=$previous` で新旧 Air と既定設定の Electron を順に起動できる。

[CPU 時間とサイクル数の比較](../../docs/lite-accounting.md)に基づき、Air だけで動的 PGO を無効にした。新着更新はゲスト内で準備し、取得の直前にホストが表示状態を確認する。

Windows App SDK の AppWindow に WebView2 を直接配置し、既存の React 画面を開く。各タイルは子ウィンドウで表示範囲を切り取る。未登録時は初回起動で X のログイン画面を自動で開く（閉じるとデモ画面）。通常起動で「設定」→「アカウント」→「X アカウントを追加」を選ぶと X のログイン画面が開く。設定完了後に追加したいタイルを選ぶ。実際の X 認証は[手動確認待ち](../../docs/specs/manual.md#auth-02)。

Air は既定で `%LOCALAPPDATA%\TimelineDeckLite\WebView2` にアカウント ID ごとの WebView2 プロファイルと `accounts.json` を保存する。同じ ID のタイルはデッキを切り替えてもログインを共有する。Cookie は WebView2 が管理する。アカウント削除時は対象の閲覧データを消去し、プロファイルの削除を依頼する。中断した登録の後片付けは次回起動時に再試行する。通常起動は同じ保存先につき 1 プロセスに限る。Electron 版の Cookie、拡張機能は読み込まない。

### ローカル試験の範囲

| 試験 | 実窓での確認 | 試験用に置き換える部分 |
| --- | --- | --- |
| 絞り込みとホーム | 同一アカウントの 2 列でタブ、リポスト、禁止・許可ワード、引用付き返信、国と言語を照合。設定の一括適用後も別の設定を維持 | 投稿、地域表示、スヌーズ用のスイッチはローカル HTML |
| プロフィール | 投稿者、引用元、本文と返信先のリンクにマウスを移動。ログイン別のキャッシュ、対象のボタン、解除キャンセルと確定を確認 | [試験ページ](../../tests/lite/lookup.html)の localStorage に操作を記録。Windows の確認ダイアログは代替 |
| 右クリックと検索 | 選択した「A & B」と投稿全文を区別。検索結果を別窓へ移し、タイルの禁止ワードが結果を隠さないことを確認 | メニューの選択、クリップボード、外部ブラウザーは代替。検索 URL までを照合 |
| 入力 | Ctrl + Shift + ↓ で過去の先頭へ移動。入力・変換中は移動せず「変換」が確定。投稿後の再表示で A と B を切り替え | WebView2 の DevTools Protocol からキーと変換中の文字を送る。物理キーボードや Windows IME の候補窓は対象外 |

補助ページの処理は [Lookup.cs](Lookup.cs)、別窓の作成・解放は [SearchWindow.cs](SearchWindow.cs) を参照。通常起動時はフォローと解除のどちらも Windows の確認を要求します。

## 設定を復元する

1. バックアップから復元する場合は、移行元で「設定」→「データ管理」→「設定をエクスポート（JSON）」を押す。
2. Air で「設定」→「データ管理」→「保存先と設定の復元」→「設定ファイル（JSON）を選択」を押す。上限は 16 MiB。ファイル名とアカウント数、デッキ数を確認する。
3. Air の保存先を確認して「復元して再起動」を押す。JSON 内の保存先は使わない。既存の `accounts.json` があれば、同じ場所に `accounts.json.<識別子>.bak` を残す。
4. 起動後に列順と保存済み検索を確認する。復元したアカウントには新しいログイン領域を使う。必要に応じて各アカウントでログインする。

画面とセッションの保存先をどちらも変えない場合は、再起動した Air がコントローラーを取得するまで終了する Air の画面用 WebView2 を最長 5 秒間保持し、同じブラウザープロセスを再利用する。旧タイルは再起動前に閉じる。保存先を変更した場合や手動で終了した場合は、この引き継ぎを行わない。

「データ管理」の「設定をエクスポート（JSON）」はデッキやアカウント、検索、表示設定を出力する。Cookie、拡張機能本体、ホスト固有の保存先は含めない。設定本体の場所は固定。別の保存先を指定すると、その配下の `TimelineDeckLite.WebView2` に画面用またはセッション用のデータを保存する。既存データは移動しない。起動時に設定が壊れていた場合は元ファイルを別名で保管し、デモ画面にバックアップ名を表示する。

[GPU 支援の比較結果](../../docs/lite-gpu.md)では無効のほうが描画の待ちとメモリの点で有利だったが、既定は有効で、「設定」→「全般」→「ハードウェアアクセラレーションを使用する」で切り替える。変更は次回の起動から反映する。`& $lite --software` と `& $lite --hardware` は、その起動に限り設定より優先する。計測で条件をそろえるときはどちらかを明示する。切り替える前に Air をすべて終了する。直前の Air のブラウザーが残っていれば、切り替え後の初回だけ終了を最長 10 秒待つ。OS の設定は変更しない。

[2 タイル表示の CPU 計測](../../docs/lite-cpu.md)では、読み込み後の回転表示を止めた効果を検証した。`--columns=24 --two-only` は測定直前に React 側で動作中の列のスピナー数を出力する。

## インストーラーの作成と検証

リポジトリのルートで PowerShell 7.3 以降と Inno Setup 7.1.1 を使います。`ISCC.exe` は PATH に追加してください。Electron 版のビルドで取得済みなら `node_modules/.cache/inno-7.1.1/ISCC.exe` も使えます。テストは Air がインストールされていない環境で実行してください。

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
pwsh -NoProfile -File scripts/lite/package.ps1 -Arch x64 -Version $version
$bundle = [IO.Directory]::CreateTempSubdirectory("Air-bundle-").FullName
Expand-Archive "out/lite/TimelineDeck-Air-$version-win-x64.zip" $bundle
ISCC.exe "/DBundle=$bundle" scripts/lite/installer.iss
$setup = "out/TimelineDeck-Air-Setup-$version-x64.exe"
pwsh -NoProfile -File tests/lite/installer.ps1 -Setup $setup -Bundle $bundle
```

## ビルドと起動

Windows x64 でリポジトリのルートから実行する。Node.js 24、.NET 10 SDK、Windows SDK、Windows App Runtime 1.8、WebView2 Runtime を用意する。Native AOT の発行には Visual Studio または Build Tools の「C++ によるデスクトップ開発」と x64 用 MSVC が必要。初回は npm 依存を復元する。

```powershell
npm ci
node apps/lite/build.mjs
dotnet publish apps/lite/Lite.csproj -c Release
$lite = "apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Air.exe"
& $lite
```

開発中に従来の .NET ビルドを使う場合は `dotnet build apps/lite/Lite.csproj -c Release -p:PublishAot=false` で、上記のパスから `publish/` を除いた実行ファイルを使う。Native AOT で通信や計測に新しい型を追加するときは [LiteJson.cs](LiteJson.cs) に登録し、発行した実行ファイルで検証する。

共有する TypeScript、CSS、テスト用投稿を変更したら、Node のビルドから再実行する。WebView2 の実タイルを確認するには `& $lite --fixture --columns=24` で起動する。列数は 4 または 24。テスト用プロファイルには一時ディレクトリを使う。ページは [共通のローカル応答](../../tests/timeline-fixture.cjs)を返す。外部サイトへの遷移は拒否する。

## 実機テスト

```powershell
npm run check
npm test
dotnet test tests/lite/Lite.Tests.csproj -c Release
node --test tests/lite/perf/metrics.test.mjs
node tests/lite/storage.mjs $lite
node tests/lite/perf/storage.mjs --lite $lite --trace
node tests/lite/accounts.mjs $lite --account-perf
node tests/lite/perf/accounts.mjs
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --verify --activation
node tests/lite/perf/run.mjs $lite --layers > layers.jsonl
node tests/lite/perf/report.mjs layers.jsonl
```

IME とプロファイルの初期化を計測するには `node tests/lite/perf/initialization.mjs $lite` を実行する。専用の一時保存先でデモを 1 回起動し、WebView2 のブラウザーメインスレッドで各処理が最初に記録されたときの所要時間を ms で出力する。記録のない項目は `null`。生のトレースは終了時に削除する。区間の重複と計測負荷があるため、値は合計せず通常起動の性能判定にも含めない。

[ブラウザーの初期化](../../docs/lite-storage-start.md#gpu-起動要求からレンダラー初期化まで)は `node tests/lite/perf/initialization.mjs $lite --controller` で調べる。デモで一度起動し、終了から 1 秒後に同じ保存先で再起動して後者だけを記録する。`--consecutive` を付けるとこの 1 秒を挟まない。時間は ms。threadMs はトレースのスレッド実行時間で、取得できない場合は null。待ち時間とトレースは診断専用で、通常起動の比較には使わない。

同じ `--controller` の出力にある `startupToMain` はブラウザーの起動イベント開始から本体の初期化開始までの ms。OS が記録したプロセス生成からの経過時間とは起点が異なる。`serviceDetails` はサービス初期化に含まれるイベントを示す。末尾が FromPrewarm の値は先読み開始から DLL イベントまでの時間。`uncovered` は子イベントに含まれない時間。[各区間の測定結果](../../docs/lite-storage-start.md#内部サービスの初期化とブラウザー本体の起動前)を参照。

初回のレイアウトを調べるときは `node tests/lite/perf/initialization.mjs $lite --layout` を実行する。`--large-text` も付けると、英語、ライトテーマ、本文 18 px の復元を試せる。`layouts` に各レイアウトの時間（ms）、再計算対象数（dirty）、全体数（total）を出力する。`shapingMs` は同じレンダラースレッドの文字配置イベントの合計で、レイアウト時間に含まれる。[試験結果](../../docs/lite-storage-start.md#初回のレイアウトと表示設定)を参照。

Windows の文字入力基盤（TSF）単体での切り分けには、リポジトリ直下から x64 の Developer PowerShell で次を実行する。日本語 IME が選択され、Microsoft IME も有効な環境を想定している。`.test-sdk` は出力先。入力方式の変更は計測プロセス内だけに限定している。

```powershell
cl /nologo /EHsc /O2 /std:c++17 tests\lite\perf\tsf.cpp /Fo.test-sdk\tsfprobe.obj /Fe.test-sdk\tsfprobe.exe ole32.lib user32.lib uuid.lib
if ($LASTEXITCODE) { throw 'TSF probe build failed' }
$order = 'current','reselect','ms','bare','factory'
foreach ($trial in 0..15) {
  foreach ($mode in $order) {
    $line = & .test-sdk/tsfprobe.exe $mode
    if ($LASTEXITCODE) { throw "TSF probe failed ($mode)" }
    $line | ConvertFrom-Json | Add-Member -NotePropertyName trial -NotePropertyValue $trial -PassThru | ConvertTo-Json -Compress
  }
  $order = $order[1,2,3,4,0]
}
```

`current` は現在の IME、`reselect` はその再選択、`ms` は Microsoft IME、`bare` は入力サービスとキーボード配列の有効化を省く対照、`factory` は現在の IME のクラスファクトリを先に取得する。時間は ms、`cyclesM` は有効化中のスレッドのサイクル数（百万単位）。trial 0 は予熱。[ブラウザー本体との比較結果](../../docs/lite-storage-start.md#入力方式と-tsf-の起動時間)も参照。

初期化前の待ち時間を調べる場合は、Windows x64 の PowerShell 7 で次のコマンドを実行する。1 行目は一時保存先を A→A→B→B と使い、2 行目は同じ保存先で 3 回ごとに前のブラウザーの終了を待つ。診断中の時間は性能判定に使わない。`wait/2/8old/main` は旧ブラウザーの最初のスレッドへの同期送信待ちを示す。`browserAfterHostMs` は旧 Air の終了から旧ブラウザーの終了まで、`readyToPaintMs` は前回の React 確認から次の初回表示までの推定時間。後者はアプリの終了と次回のプロセス起動、測定器の処理も含む。

```powershell
pwsh -NoProfile -File tests/lite/perf/browser-waits.ps1 -Lite $lite
pwsh -NoProfile -File tests/lite/perf/browser-waits.ps1 -Lite $lite -Separate -Rounds 6
pwsh -NoProfile -File tests/lite/perf/browser-waits.ps1 -Lite $lite -TrackChildren -Rounds 6
pwsh -NoProfile -File tests/lite/perf/browser-waits.ps1 -Lite $lite -TrackChildren -TrackShutdown -Rounds 6
```

3 行目は A→A→B→B の各起動で旧ブラウザーの子プロセスも追跡する。`oldUtilityExitMs` と `oldGpuExitMs` は、新ブラウザーの生成を 0 ms とした前回の最初の Utility と GPU の終了時刻。負の値は生成前に終了したことを示す。追跡しなかった場合や対象の生成時刻を照合できなかった場合、終了を確認できなかった場合は `null`。

4 行目は旧ブラウザーの最初のスレッドを別タスクで追跡する。`oldMainAfterHost` は旧 Air 終了からの経過 ms と、Windows が記録したスレッド状態または待機理由の組。観測できなかった場合は空文字、追跡しなかった場合は `null`。新ブラウザー生成からの経過時間に直すには各標本から `browserAfterHostMs - exitMs` を引く。標本間の状態は不明であり、診断処理の影響もある。

旧ブラウザーの終了時に見つかった [Windows のスレッド列挙](../../docs/lite-storage-start.md#旧ブラウザーの終了時に呼ばれる関数)と、起動時に ATOK から呼ばれた[プロセス列挙](../../docs/lite-storage-start.md#atok-とプロセス列挙)を単独で測るには、x64 の Developer PowerShell で次を実行する。各回のスレッド数またはプロセス数、スナップショット作成・列挙・合計の時間（ms）、実行サイクル数（百万単位）を出力する。trial 0 は予熱。スレッド名やプロセス ID は出力しない。

```powershell
cl /nologo /EHsc /O2 /std:c++17 tests\lite\perf\thread-snapshot.cpp /Fo.test-sdk\threads.obj /Fe.test-sdk\threads.exe
if ($LASTEXITCODE) { throw 'Thread snapshot build failed' }
.test-sdk/threads.exe
.test-sdk/threads.exe --processes
```

[復元試験](../../tests/lite/storage.mjs)は一時領域で Electron 版と Air を同時に起動する。ファイル選択ダイアログの戻り値だけを試験用に置き換え、復元、再起動、エクスポート、破損時の通知を実画面で確認する。[初回表示の比較](../../tests/lite/perf/storage.mjs)では両版を各 1 回予熱し、先に起動する版を交互に変えながら各 50 回測る。`--trace` で各回の起動時刻と処理の内訳を JSON Lines で出力する。保存したログを `node tests/lite/perf/report.mjs docs/lite-storage-draw.jsonl` のように渡すと、両版の p95、合否、Air の p95 に該当する回の内訳、起動順別の中央値を確認できる。`startup` は作成要求からコントローラー取得までをブラウザー、GPU、レンダラーの生成時刻で区切る。時刻が欠けた回や生成順が異なる回はこの内訳だけから除き、対象件数を `startup.samples` に示す。Air は初回表示の計測後に WebView2 のプロセス一覧を取得し、種類ごとに最初の生成時刻を `startBrowser`、`startGpu`、`startRenderer` などに記録する。[測定結果と読み方](../../docs/lite-storage-start.md)を参照。

[アカウント試験](../../tests/lite/accounts.mjs)は一時領域で Air を 3 回起動する。ローカル応答で A と B を登録し、別デッキでの共有、保存済み検索、再起動後の Cookie、A 削除後の B の利用を検証する。実際の X には接続しない。`--account-perf` を付けると、B のホームを 50 回再読み込みする。[Electron 版の計測](../../tests/lite/perf/accounts.mjs)も同じ HTML を使う。

`--verify` はウィンドウを表示してデモ投稿、設定、別デッキの拒否、ゲストの分離、Ctrl の番号、選択変更、拡大、別窓への移動を確認する。移動結果は `transfer.preserved` に出力する。通常起動の保存機能は検証対象に含まれない。

## 更新と休止（L06）

通常起動では画面電源とセッションの通知を購読する。画面オフ中はタイルを非表示にして更新を止め、画面が戻ってもウィンドウを最小化している間は再開しない。テスト時は実際の電源状態に依存しないよう、`--verify` で試験窓にだけ `WM_POWERBROADCAST` を送る。休止後の 6 秒間の取得件数を `displayOffRequests`、復帰後に取得した列数を `displayOnColumns` に出力する。端末ロックとスリープの実機確認は [POWER-01](../../docs/specs/manual.md#power-01) を参照。

手前の不透明なウィンドウで完全に隠れた列は自動更新を止め、3 秒後に WebView2 の休止を試みる。編集中は休止しない。一部が見えると同じページで再開する。表示中の列から 1.5 秒以上更新の通知が届かなければ、[ホストの時計](Visibility.cs)から通常の更新判定を呼び出す。編集中や読み返し中の停止条件は変わらない。通知列は間隔 0 秒でも未読の増加に応じて更新する。

[更新判定](refresh.mjs)では同じ画面内のアカウント・取得操作ごとに通信枠を共有する。WebView2 の応答から取得枠の上限、残量、解除時刻を読み取り、ページ側の観測を補助に使う。実際の X の応答ヘッダーは未確認。複数窓の共有と正式な性能比較は残っている。

個別リストと最新順の検索では、対象の通信が 2 回続けて始まらないと、次の更新時刻に同じプロファイルの WebView2 で[裏読み](Replacement.cs)する。新着が 0 件でも通信が始まれば連続回数をリセットする。読み込みと描画が済んでも、ポインターがある間は元のページを操作できる。読み込み失敗時と 45 秒以内に描画できなかった場合は元のページを残す。

[通信完了の判定](NetworkWait.cs)には WebView2 のネットワークイベントを使い、更新先の列と取得操作が一致した要求の ID を追う。通信中は元の表示を保ち、応答後の描画が落ち着いてから次の間隔を計る。18 秒を超えたら描画の安定を待って操作を戻し、元の通信が完了または失敗するまで次の自動取得を保留する。

[タイマーと通信の実画面試験](VerifyTiming.cs)は `node tests/lite/perf/run.mjs $lite --verify --timers` で単独実行できる。試験用ページで 1 秒周期のタイマーを止め、別窓で 32 px だけを残して覆い、ホームの応答を保留する。通常の `--verify` にも含まれる。

[復旧の実画面試験](VerifyRecovery.cs)は通常の `--verify` に含まれる。単独で実行するには `node tests/lite/perf/run.mjs $lite --verify --recovery` を使う。X への通信はローカルの試験応答に置き換え、ポインターの出入りはページ内のイベントで再現する。

## 比較の再現

`--layers` は空窓、空の WebView2、React デモ表示後の順で 3 秒ずつ待って Private Bytes を採取する。待ち時間を含むため、起動時間は別の `--startup` で測る。Air のログに含まれる `stages` は C# 側の経過時間。集計器が差分を取り、各区間の中央値と p95 を返す。`outside` は外部から計測した起動時間と C# 内の計測時間の差。

同じモニターと電源モードで各コマンドを順番に実行する。1280 × 680 の表示領域とタイトルバーが収まる画面を使う。ポインターをテスト窓の外に置き、計測中は窓を隠したり操作したりしない。両版は試験用に最前面に表示され、復帰の検証ではタイルの色が切り替わる。

```powershell
node tests/lite/perf/run.mjs electron > electron.jsonl
node tests/lite/perf/run.mjs $lite > lite.jsonl
node tests/lite/perf/run.mjs electron --startup > electron-start.jsonl
node tests/lite/perf/run.mjs $lite --startup > lite-start.jsonl
node tests/lite/perf/report.mjs electron.jsonl lite.jsonl electron-start.jsonl lite-start.jsonl
```

- 予備計測は `--smoke`、列数固定は `--columns=4` または `--columns=24`、復帰だけの再計測は `--resume-only` を付ける。予備計測は 6 秒 1 回で、性能判定に使わない。
- 全列、2 列、全非表示を 60 秒ずつ 5 周する。先頭 2 タイルは独立し、残りは最大 4 段で縦積みにする。更新ボタンは取得後 4 秒で再出現する。取得数と非表示時の通信を照合する。
- [外部計測](../../tests/lite/perf/run.mjs)は起動したプロセスの子孫を含め、開始と終了で CPU 時間、Private Bytes、ワーキングセットを記録する。PID と生成時刻で識別する。構成が変わった区間の CPU は無効とし、有効数を表示する。両端の間に起動して終了した短命なプロセスは拾えない。ワーキングセットの合算には共有ページの重複がある。
- 起動は新しいデータ領域でプロセスを起動してから React の `.app` を確認するまで。OS のキャッシュは消去しない。復帰は表示要求から先頭ページの resume 後 2 回目の requestAnimationFrame までを両版ともに計測する。これは画面への最終出力時刻の近似。別途、色が変わったフレームを Electron はフレーム購読、Air は PNG 取得で確認する。取得方法の異なる `captureP95` は直接比較しない。
- `--startup` は 50 回起動する。復帰も各列数で 50 回測る。集計はメモリと CPU が中央値、起動と復帰が p95。全ログは UTF-8 で保存する。
- [Electron の設定別比較](../../docs/electron-options.md)では `--startup --electron-comparison` で Electron 4 条件と GPU 無効の Air を交互に起動する。

### Windows 実機での追加試験

発行した Native AOT 版のパスを PowerShell の `$lite` に設定し、ほかの GUI 試験が動いていないときに 1 件ずつ実行する。通常の自動試験では実ブラウザーや外部配信元を使わない。

| コマンド | 条件と対象 |
| --- | --- |
| `node tests/lite/browsers.mjs $lite` | HTTP の既定が Chrome で、Edge を導入済みの環境。実ブラウザーでループバックの試験ページを開く。 |
| `pwsh -NoProfile -File tests/lite/system-picker.ps1 -Lite $lite` | JSON と PNG の保存ダイアログをキャンセル後、試験用フォルダーに PNG を保存し、Explorer で選択を確認して閉じる。実行中はダイアログに触れない。 |
| `node tests/lite/accounts.mjs $lite --media --check-cdn` | 公開 JPEG と MP4 の 2 件だけを実際の CDN から取得し、保存内容を既知の SHA-256 と照合する。配信元の変更時は参照ファイルを再確認する。 |

性能試験は `--request-times` で各区間開始からの列別の取得時刻をミリ秒で出力する。外部計測の影響を調べるときは `node tests/lite/perf/run.mjs electron --columns=24 --resume-only --resume-probe` で復帰時のプロセス情報取得を「なし・あり・あり・なし」の順に 25 周行う。

表示列数を切り替えて定常負荷を比べる場合は、両版に `--split-transition` を付ける。全列で 150 秒動かしてから、表示状態が揃った後の 2.5 秒と次の 60 秒を分ける。前者の負荷は `start.transition`、後者は `sample` に出る。列別の取得時刻も自動で記録し、負の値は前者に含める。通常試験の計測開始点は変わらない。実行中は別の GUI 試験やビルドを避ける。

```powershell
node tests/lite/perf/run.mjs electron --columns=24 --split-transition > electron24.jsonl
node tests/lite/perf/run.mjs $lite --columns=24 --split-transition > lite24.jsonl
node tests/lite/perf/report.mjs electron24.jsonl lite24.jsonl
node tests/lite/perf/report.mjs --l06 electron24.jsonl lite24.jsonl
```

4 列は `--columns=4` に変更して別名で保存する。`report.mjs` の `windows` には表示確定から 60 秒の取得数、最初の 2.5 秒の取得数、定常 60 秒の取得数が並ぶ。区間は重なるため合算しない。`--l06` は 24 列中 2 列表示専用で、分離した場合は各列 12 回を 5 周とも満たすかも調べる。

手動操作を含む試験は毎回 `$env:LITE_ACCOUNT_RUN = [guid]::NewGuid().ToString()` を設定して実行する。データは一時フォルダーの `TD-<ハイフンなしの GUID>` に残る。

- `& $lite --verify-accounts --windows --verify-shortcut=1` では `press-win-down` が出たら対象の試験窓で Win + ↓ を押す。新しい GUID で `--verify-shortcut=2` も試す。指定した窓数でボタンとキー操作の両方に `minimize-restored` が出ることを確認する。
- `& $lite --verify-accounts --verify-snap` は単画面用。各 `drag` の座標から指定の端や隅までドラッグし、`restore` は中央に戻す。コンソールに `done` を入力し、`drop` の外枠を [DECK-09](../../docs/specs/manual.md#deck-09) と照合する。
- `& $lite --verify-accounts --reading --system-menu` は表示されたメニューでコピー、ウェブ検索、X 検索を順に選択する。クリップボードと外部検索先は試験用に置き換える。
