# TimelineDeck Lite 開発版

[Native AOT 化後の CPU と起動の再比較](../../docs/lite-aot-cpu.md)では、新着確認の開始時刻を揃え、更新中の CSS 再解析とレイアウト確認を減らした。起動計測では Electron と Lite の React 検出間隔を 15 ms に統一した。

[初回コントローラーの調査と Native AOT 版の実測](../../docs/lite-controller.md)に基づき、Release の発行には Native AOT を使う。通常の `dotnet build` で作った実行ファイルとは異なる。実測に使うのは `publish` 内の Lite.exe。

[Electron との起動時間差の内訳](../../docs/lite-gap.md)を測り、WebView2 の設定を DispatcherQueue と並行して準備するようにした。`--startup --frames --timing` で描画計測後にページ内の経過時間も取得できる。

[起動処理の並行化と Electron との比較](../../docs/lite-parallel.md)では、AppWindow の表示準備と WebView2 コントローラーの初期化を重ねた。旧版の実行ファイルを指定すると `--startup --previous-lite=$previous` で新旧 Lite と既定設定の Electron を順に起動できる。

[CPU 時間とサイクル数の比較](../../docs/lite-accounting.md)に基づき、Lite だけで動的 PGO を無効にした。新着更新はゲスト内で準備し、取得の直前にホストが表示状態を確認する。

Windows App SDK の AppWindow に WebView2 を直接配置し、既存の React 画面を開く。各タイルは子ウィンドウで表示範囲を切り取る。未登録時はデモを表示する。通常起動で「設定」→「アカウント」→「X アカウントを追加」を選ぶと X のログイン画面が開く。設定完了後にホームのタイルを追加する。実際の X 認証は[手動確認待ち](../../docs/specs/manual.md#auth-02)。

Lite は `%LOCALAPPDATA%\TimelineDeckLite\WebView2` にアカウント ID ごとの WebView2 プロファイルと `accounts.json` を保存する。同じ ID のタイルはデッキを切り替えてもログインを共有する。Cookie は WebView2 が管理する。アカウント削除時は対象の閲覧データを消去し、プロファイルの削除を依頼する。中断した登録の後片付けは次回起動時に再試行する。通常起動は同じ保存先につき 1 プロセスに限る。Electron 版の設定、Cookie、拡張機能を読み込まない。設定ファイルの取り込みと複数窓の同時運用は未対応。

[GPU 支援の比較結果](../../docs/lite-gpu.md)に基づき、WebView2 の GPU 支援は既定で無効にしている。`& $lite --software` で無効を明示し、`& $lite --hardware` で WebView2 標準の GPU 設定を試せる。切り替える前に Lite をすべて終了する。OS の設定は変更しない。

[2 タイル表示の CPU 計測](../../docs/lite-cpu.md)では、読み込み後の回転表示を止めた効果を検証した。`--columns=24 --two-only` は測定直前に React 側で動作中の列のスピナー数を出力する。

## ビルドと起動

Windows x64 でリポジトリのルートから実行する。Node.js 24、.NET 10 SDK、Windows SDK、Windows App Runtime 1.8、WebView2 Runtime を用意する。Native AOT の発行には Visual Studio または Build Tools の「C++ によるデスクトップ開発」と x64 用 MSVC が必要。初回は npm 依存を復元する。

```powershell
npm ci
node apps/lite/build.mjs
dotnet publish apps/lite/Lite.csproj -c Release
$lite = "apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Lite.exe"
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
node tests/lite/accounts.mjs $lite --account-perf
node tests/lite/perf/accounts.mjs
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --layers > layers.jsonl
node tests/lite/perf/report.mjs layers.jsonl
```

[アカウント試験](../../tests/lite/accounts.mjs)は一時領域で Lite を 3 回起動する。ローカル応答で A と B を登録し、別デッキでの共有、保存済み検索、再起動後の Cookie、A 削除後の B の利用を検証する。実際の X には接続しない。`--account-perf` を付けると、B のホームを 50 回再読み込みする。[Electron 版の計測](../../tests/lite/perf/accounts.mjs)も同じ HTML を使う。

`--verify` はウィンドウを表示してデモ投稿、設定、別デッキの拒否、ゲストの分離、Ctrl の番号、選択変更、拡大、別窓への移動を確認する。移動結果は `transfer.preserved` に出力する。通常起動の保存機能は検証対象に含まれない。

## 比較の再現

`--layers` は空窓、空の WebView2、React デモ表示後の順で 3 秒ずつ待って Private Bytes を採取する。待ち時間を含むため、起動時間は別の `--startup` で測る。Lite のログに含まれる `stages` は C# 側の経過時間。集計器が差分を取り、各区間の中央値と p95 を返す。`outside` は外部から計測した起動時間と C# 内の計測時間の差。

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
- 起動は新しいデータ領域でプロセスを起動してから React の `.app` を確認するまで。OS のキャッシュは消去しない。復帰は表示要求から先頭ページの resume 後 2 回目の requestAnimationFrame までを両版ともに計測する。これは画面への最終出力時刻の近似。別途、色が変わったフレームを Electron はフレーム購読、Lite は PNG 取得で確認する。取得方法の異なる `captureP95` は直接比較しない。
- `--startup` は 50 回起動する。復帰も各列数で 50 回測る。集計はメモリと CPU が中央値、起動と復帰が p95。全ログは UTF-8 で保存する。
- [Electron の設定別比較](../../docs/electron-options.md)では `--startup --electron-comparison` で Electron 4 条件と GPU 無効の Lite を交互に起動する。
