# Lite の初回 WebView2 と Native AOT

Windows 10.0.26300、Ryzen 7 8845HS、WebView2 159.0.4402.72、Electron 45.7.0、.NET 10。GPU 支援はすべて無効。Electron も読み込みが終わったタイルの回転を停止する既定設定で測った。

## 約 368 ms の内訳

[前回](lite-gap.md)の 368 ms は、WebView2 環境の準備を確認してからコントローラーが使え、表示範囲などを設定し終わるまでの経過時間。CPU が 368 ms 働き続けたという意味ではない。今回は作成 API の呼び出しと非同期待ちを分け、初回画面が開いてから同じ環境で 2 個目を作った。子プロセスは WebView2 の GetProcessInfos と OS の生成時刻を照合した。

各条件 8 回の中央値、単位は ms。初回と 2 個目は作成要求から完了まで。ブラウザー、GPU プロセス、レンダラーは初回要求を起点としたプロセス生成時刻。各列の時間は重なる。

| 条件とログ | API が戻るまで | ブラウザー | GPU プロセス | レンダラー | 初回 | 2 個目 |
|---|---:|---:|---:|---:|---:|---:|
| [変更前、新規領域](ctl-old0.jsonl) | 4.6 | 9.7 | 254 | 353 | 400 | 23 |
| [変更前、領域再利用](ctl-old1.jsonl) | 5.9 | 9.8 | 265 | 365 | 406 | 22 |
| [Native AOT、新規領域](ctl-aot0.jsonl) | 4.3 | 11.7 | 268 | 370 | 412 | 23 |
| [Native AOT、領域再利用](ctl-aot1.jsonl) | 4.2 | 10.8 | 336 | 432 | 471 | 22 |

変更前の新規領域では、初回 400 ms のうち約 395 ms が非同期待ちだった。レンダラーの生成は要求から約 353 ms 後で、その時点までに待ち時間の大半が経過していた。GPU プロセスの存在は GPU 支援の有効化を意味しない。2 個目ではブラウザーが既に動いており、作成は 23 ms で済んだ。データ領域だけの再利用には短縮効果が見られなかった。各条件は別の時間帯に測ったため、再利用が遅延の原因とは断定できない。

[ブラウザー内部のトレース抜粋](ctl-trace.json)は別の 1 回分。ブラウザー初期化 189 ms の中に入力方式の準備 82 ms とプロファイル作成 55 ms が含まれていた。初期化後に非同期のプロファイル作成処理も約 39 ms あった。トレースは記録開始後の最初の処理を起点とし、計測自体にも負荷がある。これらの値を前表に加算したり、プロセス生成からトレース開始までの全処理を説明したりはできない。[Microsoft の初回起動に関する説明](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/performance#optimize-startup-performance)とも一致する。IME、プロセス分離、キャッシュ設定は変更せず、アプリ終了後の常駐も追加していない。

## 連続起動

[新旧 Lite と Electron の起動ログ](aot-start.jsonl)。各条件 1 回ずつ先頭をずらして 50 周、毎回新規のデータ領域で測定した。OS キャッシュは維持。1280 × 680、倍率 100% で、各回ともページ内にデモ投稿 23 件を確認した。表の時刻は起動要求からの経過時間で単位は ms。

| 条件 | ページ読み込み開始の推定値 | React 検出 | 描画中央値 | 描画 p95 | 描画 最初 → 最後の 10 回の中央値 |
|---|---:|---:|---:|---:|---:|
| 変更前 Lite | 653 | 878 | 916 | 970 | 938 → 926 |
| Native AOT Lite | 495 | 722 | 766 | 821 | 784 → 769 |
| Electron | 355 | 747 | 793 | 840 | 802 → 793 |

Native AOT は発行時に C# をネイティブコードに変換する。JSON の型情報もビルド時に生成し、ウィンドウ作成時に型を明示して表示設定を保持した。Lite の内部計測開始前と結果通知などの合計が 178 → 60 ms、内部計測開始から環境準備までが 58 → 28 ms、ブラウザー準備からページ読み込み要求までが 13 → 1 ms。環境準備からブラウザー準備までは 408 → 405 ms だった。主にホスト側が短縮した。各値は個別の中央値で、JIT の時間だけを計測した値ではない。

同じ周の描画で変更前 Lite を 50 回中 50 回、Electron を 34 回上回った。描画はホストが React の .app を確認した後の 2 回目の requestAnimationFrame。物理画面への出力は測っていない。再確認間隔は Lite が 15 ms、Electron が 80 ms で、27 ms の差は検出方法の影響を受け得る。参考として、ページの最初のコンテンツ描画（FCP）は Lite 同士で推定 886 → 739 ms。Electron は 50 回中 23 回だけ値を取得できたため、FCP の比較から除外した。

## メモリと 2 タイル表示時の CPU

[デモ画面](aot-ui.jsonl)は React 検出の 3 秒後、各 3 回。残りはローカルの固定ページ 24 枚から 2 枚を表示し、22 枚を休止した。10 秒待ってから 60 秒ずつ連続 5 区間、表の順と逆順で各 1 セット、計 10 区間。いずれも子プロセスを含む合計の中央値。メモリは MiB で、WS（ワーキングセット）には共有ページの重複を含む。

| 条件とログ | デモ Private Bytes | 2 枚 Private Bytes | 2 枚 WS | CPU 時間 ms/分 | サイクル 億/分 |
|---|---:|---:|---:|---:|---:|
| [変更前 Lite](aot-previous.jsonl) | 139.28 | 296.48 | 666.45 | 406 | 23.22 |
| [Native AOT Lite](aot-lite.jsonl) | 133.30 | 287.40 | 617.59 | 461 | 27.10 |
| [Electron](aot-electron.jsonl) | 156.70 | 886.56 | 2915.77 | 976 | 56.46 |

全 30 区間でプロセス構成は安定し、表示中の 2 枚だけが取得を続けた。28 区間は 24 回取得。最初のセットで Native AOT の第 2 区間は 25 回、Electron の第 1 区間は 20 回だった。3 条件の同じ位置を除いた 8 区間でも、表の順に CPU 時間は 367、430、937 ms/分、サイクルは 22.78、25.41、56.44 億/分となった。

Native AOT は Electron に比べて 2 枚表示時の Private Bytes が 67.6%、CPU 時間が 52.8%、サイクルが 52.0% 少ない。変更前 Lite に対して CPU 時間は 13.5%、サイクルは 16.7% 増えた。ただしセット別の CPU 時間中央値は変更前が 359 → 453、Native AOT が 859 → 359、Electron が 1172 → 922 ms/分。新旧 Lite の大小関係は入れ替わり、増加を AOT の影響とは断定できない。

## 再測定

[ビルドの前提](../apps/lite/README.md)を確認し、変更前の実行ファイルと同梱ファイルを別途保存しておく。変更後の AOT 無効ビルドとはコードも異なる。以下は PowerShell の例。診断は起動比較とは別に行い、変更前の診断には計測処理だけを追加した。

```powershell
npm run build
node apps/lite/build.mjs
dotnet publish apps/lite/Lite.csproj -c Release
$lite = 'apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Lite.exe'
$previous = '.test-sdk/pre-controller/Lite.exe'
node tests/lite/perf/run.mjs $lite --startup --controller --launches=8
node tests/lite/perf/run.mjs $lite --startup --controller --launches=8 --reuse
node tests/lite/perf/run.mjs $lite --startup --previous-lite=$previous --timing --launches=50 > start.jsonl
$targets = $previous, $lite, 'electron'
foreach ($n in 0..2) {
  foreach ($i in 0..2) { node tests/lite/perf/run.mjs $targets[($n + $i) % 3] --graphics }
}
foreach ($i in 0,1,2,2,1,0) { node tests/lite/perf/run.mjs $targets[$i] --columns=24 --two-only }
# 保存済みログの再集計
node tests/lite/perf/report.mjs (Get-ChildItem docs/aot-*.jsonl,docs/ctl-*.jsonl).FullName
```
