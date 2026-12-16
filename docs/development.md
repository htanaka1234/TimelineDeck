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

共有する判断は `packages/core` に置き、Electron を起動せずに検証できるようにします。表示は `packages/web`、ウィンドウやセッションは `apps/electron`、ファイル操作や OS との連携は `packages/platform` が担当します。

別のホストで画面を再利用するときは、[DeckHost](../packages/core/src/deck.ts) を実装して `createDeckClient` の戻り値をローカル画面だけに公開します。X のページには `window.deck` を渡しません。メインフレームと配信元を確認し、隔離した実行環境で [GuestHost](../packages/core/src/layout.ts) を [startGuest](../packages/web/src/guest.ts) に渡します。

## 検証と配布

変更後は `npm run check` と `npm test` を実行し、画面テストは一つずつ実行します。パッケージ版は `npm run package` の後、[CI](../.github/workflows/ci.yml) の `--packaged` 付きコマンドを順に実行します。プロファイルと画面キャプチャは `.test-*` に残ります。実際の X に接続する `npm run test:login` は CI の対象外です。認証情報は入力しません。

インストーラーの初回ビルドでは PowerShell 7 で [Inno Setup](https://jrsoftware.org/inno-setup/downloads/verify) を取得し、SHA-256 と発行元の署名を確認してから展開します。サイレントインストールでは設定の復元と自動起動を省略します。インストールテストは既存の登録や同名のショートカットがあると中止します。

ARM64 版は `npm run package -- arm64` で作成します。配布時にはルートの `package.json` でリリース番号、`repository.url`（フィードバック先と ZIP 更新元）、`wingetId`（登録済みパッケージ）、`updateFeed`（[Electron の更新先](https://www.electronjs.org/docs/latest/api/auto-updater)）を管理します。ZIP 版は承認と照合を経てダウンロードフォルダーに展開し、旧版を残します。更新条件は [UPDATE-01 と UPDATE-02](specs/README.md#拡張機能と配布版) を参照してください。[CI の成果物](https://github.com/htanaka1234/TimelineDeck/actions/workflows/ci.yml) は 1 日間だけ保存されます。GitHub Releases への公開は手動です。

### macOS プレビュー

Apple Silicon または Intel の対象 Mac で、Node.js 24（開発ヘッダーを含む公式配布版）と Xcode Command Line Tools を使い、以下を順に実行します。ビルドには `xcrun clang++` を使います。

```sh
npm ci
npm test
npm run package:mac
npm run test:mac
```

`npm run test:mac` は ZIP の作成・再展開、起動確認、ネイティブの休止と復帰、一時フォルダーへのインストール・差し替え、パッケージ版の画面テストを順番に実行します。起動確認だけなら `npm run test:mac:smoke` です。実際の X へのログインは要りません。実行中はテスト用ウィンドウが表示されることがあります。

[macOS CI](../.github/workflows/macos.yml) は `macos-15`（arm64）と `macos-15-intel`（x64）で各 CPU 用の ZIP を検証し、全ステップが成功したジョブだけが `TimelineDeck-macos-<arch>-preview` を 7 日間保存します。配布用 Developer ID 署名や公証は行いません。

| Windows との対応 | Mac での検証と範囲 |
| --- | --- |
| `npm test`・`test:freeze` | 共通の単体テスト、フォーカスを模擬しない Electron での動画再生中・下書き中の休止条件と復帰。Windows のブラウザー登録は Mac では対象外。`test:mac:occlusion` は実際の前面ウィンドウで左タイルだけを覆い、自動取得停止・3 秒の猶予・再読み込みなしの復帰と、右タイルの取得継続を確認します。Quartz から参照するのは矩形・前後関係・不透明度などのみで、画面収録やアクセシビリティ権限は不要です。Dock などのシステム面とアプリ内の補助描画面は遮蔽物に含めません。透過・特殊形状の窓のピクセル単位の判定は行いません。 |
| `installer.ps1`・`portable.mjs` | ZIP の SHA-256、全ファイル・実行権限・リンク、アーキテクチャ、Info.plist、アドホック署名、展開後の起動。日本語と空白を含む一時パスで同一ビルドを差し替え、`storage.mjs` で設定・バックアップ・Cookie の保持と復元を確認。アプリバンドル内に保存先を指定した場合の拒否も確認します。異なるバージョン間の更新、Inno Setup、レジストリやショートカットを検証したことにはなりません。 |
| `desktop`・`multiwindow`・`tiles` | DECK-01/03/06、TILE-01/03/05 など。macOS の赤・黄・緑ボタンとは別にアプリの操作バーで個別退避と一括閉じを行い、メニューバーの復元コマンドを使います。実際の Electron メニュー項目を呼び出し、Dock 復元は `activate` イベントを合成して確認します。 |
| `scaling` | ネイティブ表示倍率での移動・最大化・復元、デッキと設定ウィンドウの作業領域への補正（DECK-08）、選択枠の左右と非選択タイルの幅、小数倍率での枠。125% のレンダラー拡大は Windows の DPI 設定や Retina 実機の代替ではありません。 |
| `views`・`accounts`・`topics`・`filters`・`home-words`・`incremental` | 共通のローカル X ページを使い、認証画面、権限分離、閲覧、メディア、アカウント削除、拡張機能、通知、フィルター、差分更新、スクロール復元などを検証します。ロック・スリープは模擬イベントです。 |

[共通仕様の手動確認](specs/manual.md) は引き続き別です。特に実際の認証・投稿・ロック/復帰と更新手順は CI 成功から推定しません。Mac 実機では以下も確認してください。

1. 背面のデッキをクリックし、最初のクリックで X のリンクや投稿操作を誤発火しないこと、ホイールでのアクティブ化と IME 変換中のキー動作を確認します。Win32 の HWND、IME、透明なキャプション、スナップのテストは Windows 専用です。
2. Retina と外部画面の間で移動・ズーム・タイル表示・復元を試し、メニューバーや Dock と重ならず、意図した画面またぎは維持されることを確認します。
3. システムの最小化・復元と、アプリの個別退避・一括復元（Dock をクリックして一括閉じしたデッキだけ復元）をそれぞれ試します。デッキと設定ウィンドウを画面端にドラッグし、ボタンを押したまま止めても補正されず、放した後に補正されることを確認します。CI では、許可済みの OS セッションでのみネイティブボタンを押したまま、実ウィンドウの位置を指定して補正を検証します。物理的なタイトルバーのドラッグは手動確認です。入力注入が使えない場合は、ボタン保持の単体テストと実ウィンドウの補正テストまでです。Finder からの初回起動と Gatekeeper の扱いは、このプレビューの自動検証外です。
