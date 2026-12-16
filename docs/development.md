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

Node.js 24 を用意し、対象の Mac で `npm ci`、`npm run package:mac`、
`npm run test:mac` を実行します。成果物は
`out/TimelineDeck-darwin-arm64/TimelineDeck.app` または
`out/TimelineDeck-darwin-x64/TimelineDeck.app` です。
[macOS CI](../.github/workflows/macos.yml) は Apple Silicon と Intel それぞれで
ZIP を展開し直し、架空データでパッケージの起動とデッキ表示を確認します。

プレビューは配布用の Developer ID 署名・公証、実際の X ログイン、
Windows 固有機能との同等性を保証しません。Windows 版のインストーラーと更新手順は変更しません。
