# TimelineDeck の開発

**日本語** · [English](development.en.md)

[インストール](../README.md) · [更新と設定の復元](maintenance.md)

## ソースから起動する

Windows x64、Node.js 24、npm 12 で開発しています。
Windows でソースからビルドするには、Visual Studio Build Tools の「C++ によるデスクトップ開発」（MSVC と Windows SDK）が必要です。ARM64 版を作る場合は ARM64 用の MSVC ツールも追加してください。配布版を使うだけならビルドツールは不要です。
初回は npm レジストリと Electron の配布元に接続できる環境が必要です。

```powershell
npm ci
npm start
```

| コマンド | 内容 |
| --- | --- |
| `npm run check` | TypeScript の型検査 |
| `npm test` | ビルドと単体テスト |
| `npm run test:ui` | 専用プロファイルでデモを操作し、ローカルの模擬ページでアカウント分離や投稿画面を検証 |
| `npm run test:storage` | 一時フォルダーで設定の復元、保存先の分離、再起動後のセッションを検証 |
| `npm run test:login` | 未ログインの専用プロファイルで実際の X ログインフォームを確認。認証情報の入力なし |
| `npm run package` | Windows 用実行ファイルと必要なファイルを `out` に出力 |
| `npm run package -- arm64` | Windows ARM64 版をビルド |
| `npm run zip` | ビルド済みの Windows x64 版を ZIP にまとめ、照合用の `.sha256` ファイルを出力 |
| `npm run installer` | Windows x64 版とインストーラー、照合用の `.sha256` ファイルを `out` に出力 |
| `npm run test:installer` | ビルドしたインストーラーで一時インストール、上書き、設定の復元、アンインストールを検証。既存の登録や同名ショートカットがある場合は中止 |
| `node tests/desktop.mjs --packaged` | Windows x64 版の実行ファイルでデモと復元を検証 |
| `node tests/scaling.mjs --packaged` | 表示倍率 125% でデッキをドラッグし、最大化からの復元を繰り返しても実寸が変わらず、選択タイルの左右の枠が隠れないことを検証 |
| `node tests/tiles.mjs --packaged` | タイルの縦積み、キーボード操作、高さの固定、境界のドラッグ、X の表示範囲と番号表示を検証 |
| `node tests/multiwindow.mjs --packaged` | 複数デッキの同時編集、下書き、トレイ常駐と復元対象、タイルごとの破棄とスクロール位置の復元、最大化中の更新と終了、最小幅とサイズの復元、セッションと取得制限の共有を検証 |
| `node tests/views.mjs --packaged` | Windows x64 版の実行ファイルでローカルの模擬 X ページを操作して検証 |
| `node tests/topics.mjs --packaged` | 模擬アカウントでスヌーズの再設定と通知の未読数に応じた更新・既読処理を検証 |
| `node tests/filters.mjs --packaged` | 全体・引用・リプライごとの国・地域と言語の絞り込み、アカウントと全デッキへの反映を検証 |
| `node tests/home-words.mjs --packaged` | ホームのタブ選択、ワードの登録と優先順位、境界ドラッグ、画像・動画・リンクの縮小位置、画像の横スクロールとぼかしを検証 |
| `node tests/incremental.mjs --packaged` | 差分取得、先頭位置の履歴と移動、表示位置の復元、レート制限と自動更新の一時停止・再開を検証 |
| `node tests/portable.mjs` | ZIP の SHA-256 を照合し、展開した各ファイルをビルド元と比較 |

インストーラーの初回ビルドでは PowerShell 7 で [Inno Setup 7.1.1](https://github.com/jrsoftware/issrc/releases/tag/is-7_1_1) を取得し、SHA-256 と[発行元の署名](https://jrsoftware.org/inno-setup/downloads/verify)を確認してから `node_modules\.cache` に展開します。サイレントインストールでは対話式の設定復元と自動起動を省略します。

`scripts/windows.mjs` は `src/window.c` をコンパイルして `window.dll` を生成します。デッキ移動時のサイズ維持、初回クリックの判定、トレイ用ウィンドウの IME 制御に使います。配布版では `resources` に同梱します。

`tests/incremental.mjs` から呼び出す `tests/activation.mjs` は、テスト専用の透明なデッキに `WM_MOUSEACTIVATE` を送り、前後関係、クリック位置、先頭ジャンプボタンの表示状態による動作の違いを検証します。`tests/profile-card.mjs` はローカルのテスト用ページを使って最小幅でのカードの表示と再利用を確認します。`tests/multiwindow.mjs` はトレイ用ウィンドウの入力コンテキストと右クリック時のメニューを確認します。

テストの画面キャプチャとプロファイルは `.test-*` に保存します。
画像の出典は [NOTICE.txt](../NOTICE.txt) を参照してください。

## 配布用ビルドの更新設定

配布時には `package.json` の `repository.url` でフィードバック先、`wingetId` で登録済みの更新対象、`updateFeed` で [Electron の更新先](https://www.electronjs.org/docs/latest/api/auto-updater) を指定できます。
ZIP 版の更新先を設定したビルドでは、GitHub の安定版リリースにある `TimelineDeck-win32-x64.zip` または `TimelineDeck-win32-arm64.zip` が更新対象です。
新しいバージョンのダウンロードを承認すると、アプリは GitHub の配布情報に含まれる SHA-256 と照合し、ダウンロードフォルダーに展開して新版で再起動します。
旧版は元のフォルダーに残ります。

## CI

`main` へのプッシュと `main` 宛てのプルリクエストで CI を実行します。[GitHub Actions](https://github.com/htanaka1234/TimelineDeck/actions/workflows/ci.yml) から手動でも実行できます。
Windows Server 2025 と Node.js 24.23.0 で `npm ci` を実行し、型検査、単体テスト、Windows x64 版のビルド、インストールと設定復元、画面操作、ZIP の検証を行います。
画面操作にはローカルの模擬ページを使います。実際の X に接続する `npm run test:login` は CI の対象外です。

画面テストは一つずつ実行します。非表示のウィンドウでも描画が続くように、テスト中だけ Electron の描画フレームを購読します。通常起動時の描画や自動更新には影響しません。
手元で画面テストを再現するには、`npm run package` の後、上の表の `--packaged` 付きコマンドを順番に実行してください。

`main` での検証に成功すると、インストーラー、ZIP とそれぞれの `.sha256` を実行結果の `TimelineDeck-win32-x64` に 1 日間保存します。GitHub Releases への公開は手動です。
