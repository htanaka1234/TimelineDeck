# TimelineDeck の開発

**日本語** · [English](development.en.md)

[インストール](../README.md) · [更新と設定の復元](maintenance.md)

## ソースから起動する

Windows x64、Node.js 24、npm 12 で開発しています。
Windows でソースからビルドするには、Visual Studio Build Tools の「C++ によるデスクトップ開発」（MSVC と Windows SDK）が必要です。ARM64 版を作る場合は ARM64 用の MSVC ツールも追加してください。配布版を使うだけならビルドツールは不要です。
初回は npm レジストリと Electron の配布元に接続できる環境が必要です。

以下のコマンドはリポジトリのルートで実行します。`npm ci` で依存関係をインストールし、npm ワークスペース間のリンクを作成します。

```powershell
npm ci
npm start
```

[npm スクリプト](../package.json) · [共通仕様](specs/README.md) · [手動確認](specs/manual.md) · [画像の出典](../NOTICE.txt)

## 機能を追加する場所

Electron 版で先に試作します。利用者から見た動作や権限が変わる場合は、[仕様の更新手順](specs/workflow.md)に従います。

共有する判断は `packages/core` に置き、Electron を起動せずに検証できるようにします。React 画面は `packages/web`、X ページの注入処理は `packages/guest`、両者が使う DOM 操作は `packages/dom`、ウィンドウやセッションは `apps/electron`、ファイル操作や OS との連携は `packages/platform` が担当します。

別のホストで画面を再利用するときは、[DeckHost](../packages/core/src/deck.ts) を実装して `createDeckClient` の戻り値をローカル画面だけに公開します。X のページには `window.deck` を渡しません。メインフレームと配信元を確認し、隔離した実行環境で [GuestHost](../packages/core/src/layout.ts) を [startGuest](../packages/guest/src/guest.ts) に渡します。

タイルの自動更新の手順は [TileRefresh](../packages/core/src/tile-refresh.ts)、X の通信のうち監視して保留するものは [traffic](../packages/core/src/traffic.ts) にあります。別のホストは `TilePort` でビューの操作（命令の送信、ホイール入力、画面の取得、描画抑制）だけを実装し、ネットワークの通知から `timelineRequest` と `holdsTimelineRequest` を呼びます。`timelineRequest` は HTTPS の X / Twitter 以外の通信を対象外にするので、ホストはすべての通知をそのまま渡せます。

ゲストからのメッセージは必ず [parseGuestSignal](../packages/core/src/guest-signals.ts) を通してから扱います。ただし、これは入力の形を確かめるだけで、送信元の認証にはなりません。メインフレームと X の配信元を確認しても、ページ本体のスクリプトと隔離したゲストは区別できません。隔離した送信経路を持たないホストでは、フォロー・フォロー解除などのアカウント操作をゲストからのメッセージだけで実行せず、アプリの画面での操作に限ります。そのようなホストを実装するときは、ページ本体から送ったメッセージでアカウント操作が実行されないことをテストで確認します。

### JSON でホストに接続する

Electron は従来の IPC を使います。文字列で通信するホストでは、文書ごとに [TextPort](../packages/core/src/wire.ts) を作り、遷移時に接続の `close()` を呼びます。受信側でフレーム、配信元、タイルの所有者を特定します。ページが送信する識別子を権限の根拠にしません。

- ローカル画面は [connectDeck](../packages/core/src/wire-deck.ts) の結果の `client` を React 起動前に公開します。別窓、保存先、拡張などは `client.capabilities` の実装があるときだけ使います。JSON 版が交渉できるデッキの任意機能は現在 `web` です。
- X のメインフレームには [connectGuest](../packages/core/src/wire-guest.ts) の `host` を隔離した実行環境で渡します。ホストは startGuest の購読後に初回 config を送ります。ネイティブの応答監視がない場合だけ `pageRates` を選びます。[observeTimeline](../packages/guest/src/observe.ts) はページ側で実行し、観測値だけを中継します。既存の API を復元するため、解除関数を保持します。ホストは現在のアカウントと操作からキーを作り、RateLimits.observePage に渡します。XHR と fetch で読めない残数は不明です。X 自身の通信は停止できません。
- `saveMedia` の URL は受信側でも [mediaURL](../packages/core/src/media.ts) で検査します。バイナリは [mediaReceiver](../packages/platform/src/media-transfer.ts) を文書ごとに作り、切断時に close します。保存先を決めるのはホストです。保存コールバックが戻ると一時ファイルは消えます。

[接続テスト](../tests/wire-ui.mjs) はビルド後に `node tests/wire-ui.mjs` で実行します。WebView2 と Android の実機テストは別途必要です。

## 検証と配布

Web タイルの拡張機能は、ビルド後に `node tests/web-tile.mjs` で検証します。`npm run test:extensions` は [Chrome ウェブストアの 10 種](store-extensions.md)を取得し、一時プロファイルで実行します。外部通信が必要です。

変更後は `npm run check` と `npm test` を実行し、画面テストは一つずつ実行します。パッケージ版は `npm run package` の後、[CI](../.github/workflows/ci.yml) の `--packaged` 付きコマンドを順に実行します。プロファイルと画面キャプチャは `.test-*` に残ります。実際の X に接続する `npm run test:login` は CI の対象外です。認証情報は入力しません。

インストーラーの初回ビルドでは PowerShell 7 で [Inno Setup](https://jrsoftware.org/inno-setup/downloads/verify) を取得し、SHA-256 と発行元の署名を確認してから展開します。サイレントインストールは設定の復元を省略します。アプリが `/UPDATEPID` を指定したときだけ、旧プロセスの終了を待ってインストールし、新版を起動します。インストールテストは既存の登録や同名のショートカットがあると中止します。

ARM64 版は `npm run package -- arm64` で作成します。標準の Windows 版は GitHub Releases の直近 20 件から、製品、CPU、配布形式が一致する最新版を選びます。タグは `v<バージョン>`、ファイル名は[配布例](releases/v1.0.0-beta.1.md)に合わせます。GitHub の `digest` に SHA-256 が必要です。Electron ではルートの `package.json` の `repository.url`、未設定なら `homepage` を使います。`wingetId` と `updateFeed` は専用の配布経路用です。

ビルド後に `node tests/app-update.mjs` で Electron の通知、照合失敗、再試行、起動引数を確認できます。Air の手順は[配布試験](../apps/lite/README.md)を参照してください。[共通仕様](specs/README.md#拡張機能と配布版)と[実機での確認](specs/manual.md#update-02)も確認します。[CI の成果物](https://github.com/htanaka1234/TimelineDeck/actions/workflows/ci.yml) は 1 日間だけ保存されます。GitHub Releases への公開は手動です。

### WinGet への申請

リリースの公開後に `node scripts/winget.mjs` を実行すると、最新版のマニフェストを `out/winget` に作ります。タグを渡すと、その版を対象にします。[WinGet](../.github/workflows/winget.yml) を手動で実行して検証し、`manifests` 以下を [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) のフォークにコピーしてプルリクエストを送ります。題名は `New version: htanaka1234.TimelineDeck version <版>` とします。[古いプレリリースの整理](../.github/workflows/prerelease-retention.yml)は、登録済みの版と、この題名で審査中の版を残します。

### Windows ARM64 の配布試験

PowerShell 7 で `npm run installer -- -Architecture arm64` を実行すると、パッケージと Setup の両方が ARM64 向けになります。`npm run zip -- -Architecture arm64` で同じパッケージを圧縮します。対象を省略した場合は Node.js の `process.arch` を使います。

`node tests/portable.mjs --arch=arm64` は ZIP のハッシュ、展開内容、実行ファイルとネイティブ部品の CPU 種別を確認します。ARM64 端末で `--launch` を付けると、展開版を起動してアプリ内の CPU 種別と設定の復元も確認します。インストール試験は専用の利用者環境で `npm run test:installer -- -Architecture arm64` を実行します。

### タイル休止の計測

`npm run build` の後に `npm run test:tile-perf -- --smoke` で動作を確認します。ローカルの固定ページを使い、4 列と 24 列で全表示、2 列表示、全非表示を順に試します。計測中は手前に窓が表示されます。マウスを窓の外に置き、画面をロックしないでください。

本計測は `npm run test:tile-perf` です。各状態を 60 秒ずつ 5 回、復帰から描画までを各構成で 50 回計測します。`-- --columns=24` で 24 列だけを選べます。JSON Lines の `sample` にメインプロセスの CPU 時間、全プロセスのワーキングセット合計、固定ページの取得件数を記録します。共有メモリは重複して数えるため、同じ環境同士で比較します。`--external` は内部の CPU・メモリ採取を省きます。外部計測では `environment.pid` を対象に `start` と `sample` の時刻を使います。

### Linux プレビュー

Ubuntu 24.04 LTS x64 の X11 と Wayland を対象にしています。[Linux CI](../.github/workflows/linux.yml) の成果物またはローカルビルドから `TimelineDeck-linux-x64.tar.gz` と同名の `.sha256` を取得し、両方を置いたディレクトリで次を実行します。展開先には既存のアプリがない場所を選んでください。

```sh
sha256sum --check TimelineDeck-linux-x64.tar.gz.sha256 &&
tar -xzf TimelineDeck-linux-x64.tar.gz &&
./TimelineDeck-linux-x64/TimelineDeck
```

通常のユーザー権限で起動します。自動更新には対応していません。更新時はアプリを終了し、新しい版を別のディレクトリに展開します。

Ubuntu 24.04 では [AppArmor によるユーザー名前空間の制限](https://documentation.ubuntu.com/release-notes/24.04/#unprivileged-user-namespace-restrictions) により、展開直後のアプリが `The SUID sandbox helper binary was found, but is not configured correctly` と表示して終了する場合があります。管理者に、配布元を確認したうえで管理者が管理する固定の設置先にアプリを配置し、その実行ファイルに限って `userns` を許可するよう依頼してください。アプリの起動には一般ユーザーを使い、Chromium のサンドボックスとシステム全体の制限を維持します。

Linux CI は使い捨てのランナー上で、ビルドした実行ファイルとテスト用の一時展開先に限って AppArmor プロファイルを読み込みます。配布アーカイブにプロファイルは含まれません。

ビルドには Linux x64 版の Node.js 24、npm、GNU tar と sha256sum が必要です。リポジトリ直下で `npm ci`、`npm test`、`npm run package:linux` を順に実行します。配布用のファイルは `out/` に生成されます。

#### 展開版の試験

X11 で `npm run test:linux:smoke -- --ozone-platform=x11 --require-minimize`、Wayland で `npm run test:linux:smoke -- --ozone-platform=wayland` を実行します。各試験はチェックサムを照合し、一時ディレクトリに展開したアプリをサンドボックス有効のまま起動します。2 窓の表示、再起動後の設定とテスト用 Cookie の保持を確認します。X へのログインは不要です。

#### 開発版のウィンドウ試験

Linux x64 で `npm run build` 後、`npm run test:linux:window -- --ozone-platform=x11 --require-minimize` をウィンドウマネージャーのある環境で実行します。最小化、復元、非表示、再表示、最後の窓を閉じた後の終了を確認します。Wayland では `npm run test:linux:window -- --ozone-platform=wayland` で実際に届いた通知を記録します。最小化通知が来ない環境では、最小化中の休止は保証できません。

通常起動ではトレイに常駐しません。別の窓による遮蔽と画面ロックの判定は対象外です。`npm run test:freeze` はデッキを閉じて再び開く試験のため、テスト時に限り最後の窓を閉じた後もプロセスを保持します。

### macOS プレビュー

Apple Silicon 搭載の Mac に arm64 版の Node.js 24（開発ヘッダーを含む公式配布版）と Xcode Command Line Tools をインストールし、以下を順に実行します。ビルドには `xcrun clang++` を使います。

```sh
npm ci
npm test
npm run package:mac
npm run test:mac
```

`npm run test:mac` は ZIP の作成・再展開、起動確認、ネイティブの休止と復帰、一時フォルダーへのインストール・差し替え、パッケージ版の画面テストを順番に実行します。起動確認だけなら `npm run test:mac:smoke` です。実際の X へのログインは要りません。実行中はテスト用ウィンドウが表示されることがあります。

[macOS CI](../.github/workflows/macos.yml) は `macos-26` か `macos-15` で arm64 版の ZIP を検証します。全ステップが成功すると、ZIP とチェックサムを `TimelineDeck-macos-arm64-preview` として 7 日間保存します。配布用 Developer ID 署名や公証は行いません。

PR では [macos-pr.yml](../.github/workflows/macos-pr.yml) が両方の runner に同時に申し込み、先に割り当てられたほうだけで試験します。割り当てられなければ、45 分間を目安に申し込み直します。

- 試験が失敗すると、`macOS tests` が失敗になります。
- 最後まで runner を確保できないと、`macOS tests` は成功扱いになり、`macOS NOT tested (no runner)` が「スキップ」ではなく「成功」と表示されます。この場合、macOS では何も試験していません。
- フォークからの PR では実行しません。

試験していないコミットは、Actions の「macOS preview」を手動で実行して確かめます。macOS 版を公開する前に、公開するコミットでの成功を確認してください。

| Windows との対応 | Mac での検証と範囲 |
| --- | --- |
| `npm test`・`test:freeze` | 共通の単体テスト、フォーカスを模擬しない Electron での動画再生中・下書き中の休止条件と復帰。Windows のブラウザー登録は Mac では対象外。`test:mac:occlusion` は実際の前面ウィンドウで左タイルだけを覆い、自動取得停止・3 秒の猶予・再読み込みなしの復帰と、右タイルの取得継続を確認します。Quartz から参照するのは矩形・前後関係・不透明度などのみで、画面収録やアクセシビリティ権限は不要です。Dock などのシステム面とアプリ内の補助描画面は遮蔽物に含めません。透過・特殊形状の窓のピクセル単位の判定は行いません。 |
| `installer.ps1`・`portable.mjs` | ZIP の SHA-256、全ファイル・実行権限・リンク、アーキテクチャ、Info.plist、アドホック署名、展開後の起動。日本語と空白を含む一時パスで同一ビルドを差し替え、`storage.mjs` で設定・バックアップ・Cookie の保持と復元を確認。アプリバンドル内に保存先を指定した場合の拒否も確認します。異なるバージョン間の更新、Inno Setup、レジストリやショートカットを検証したことにはなりません。 |
| `desktop`・`multiwindow`・`tiles` | DECK-01/03/06、TILE-01/03/05 など。OS の最小化と操作バーの「－」で対象のデッキだけが閉じることを確認します。実際の Electron メニュー項目を呼び出し、Dock 復元は `activate` イベントを合成して確認します。 |
| `scaling` | ネイティブ表示倍率での移動・最大化・復元、デッキと設定ウィンドウの作業領域への補正（DECK-08）、選択枠の左右と非選択タイルの幅、小数倍率での枠。125% のレンダラー拡大は Windows の DPI 設定や Retina 実機の代替ではありません。 |
| `views`・`accounts`・`topics`・`filters`・`home-words`・`incremental` | 共通のローカル X ページを使い、認証画面、権限分離、閲覧、メディア、アカウント削除、拡張機能、通知、フィルター、差分更新、スクロール復元などを検証します。ロック・スリープは模擬イベントです。 |

[共通仕様の手動確認](specs/manual.md) は引き続き別です。特に実際の認証・投稿・ロック/復帰と更新手順は CI 成功から推定しません。Mac 実機では以下も確認してください。

1. 背面のデッキをクリックし、最初のクリックで X のリンクや投稿操作を誤発火しないこと、ホイールでのアクティブ化と IME 変換中のキー動作を確認します。Win32 の HWND、IME、透明なキャプション、スナップのテストは Windows 専用です。
2. Retina と外部画面の間で移動・ズーム・タイル表示・復元を試し、メニューバーや Dock と重ならず、意図した画面またぎは維持されることを確認します。
3. 黄色い最小化ボタンでデッキを個別にしまい、メニューバーから戻せることを確認します。一括閉じの後は Dock をクリックし、一括で閉じたデッキだけが戻ることを確認します。デッキと設定ウィンドウを画面端にドラッグし、ボタンを押したまま止めても補正されず、放した後に補正されることを確認します。CI では、許可済みの OS セッションでのみネイティブボタンを押したまま、実ウィンドウの位置を指定して補正を検証します。物理的なタイトルバーのドラッグは手動確認です。入力注入が使えない場合は、ボタン保持の単体テストと実ウィンドウの補正テストまでです。Finder からの初回起動と Gatekeeper の扱いは、このプレビューの自動検証外です。
