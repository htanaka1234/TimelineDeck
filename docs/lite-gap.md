# Lite と Electron の起動時間差

[前回](lite-parallel.md)の描画までの差は約 145 ms。今回は同じ端末で変更前 Lite と Electron を再測定して 142 ms、変更後は 126 ms だった。Windows 10.0.26300、Ryzen 7 8845HS、WebView2 159.0.4402.72、Electron 45.7.0。すべて GPU 支援を無効にし、読み込み後にスピナーを停止した。

## ページの読み込み開始を境に分ける

[起動ログ](gap-start.jsonl)は新旧 Lite と Electron が各 50 回。1 周ごとに先頭の条件をずらし、プロファイルは毎回新規、OS キャッシュは維持。1280 × 680、倍率 100% でデモを表示し、全 150 回で投稿 23 件を DOM 上で確認した。

| 条件 | 起動要求 → 読み込み開始の推定値 | 読み込み開始 → 描画 | 起動要求 → React 検出 | 起動要求 → 描画 | 描画 p95 |
|---|---:|---:|---:|---:|---:|
| 変更前 Lite | 624 | 253 | 836 | 870 | 929 |
| 変更後 Lite | 598 | 255 | 808 | 854 | 886 |
| Electron | 339 | 386 | 680 | 728 | 745 |

単位は ms。p95 以外は各列を個別に集計した中央値で、内訳の和と全体の中央値には差がある。周ごとに比較すると変更後 Lite は 50 周中 42 周で React 検出が早く、41 周で描画が早かった。各周での描画短縮量の中央値は 27 ms。

変更前 Lite はページ読み込み開始までに Electron より約 285 ms 多く要した。一方、そこから描画までの時間は約 134 ms 短かった。変更後も読み込み開始までに約 259 ms の差が残った。

### どこで時間がかかるか

Lite の内部時計で、環境の準備を確認してコントローラー作成に進むまでが 80 → 54 ms、そこからブラウザー準備完了までは 369 → 368 ms。ページ読み込み開始も約 25 ms 早まった。WebView2 のコントローラーを待つ区間だけで、Electron の起動要求からページ読み込み開始までの約 339 ms を上回る。両版ではブラウザーの初期化とページの読み込みが重なる範囲が異なるため、この区間をそのまま WebView2 固有の追加コストとはみなせない。

[Lite の実装](../apps/lite/Program.cs)では、従来 DispatcherQueue の起動後に行っていた CoreWebView2EnvironmentOptions の生成を、キューの準備と並行して実行する。SDK 1.0.3179.45 の Microsoft.Web.WebView2.Core.winmd で設定クラスの Threading が Both、MarshalingBehavior が Agile であることを確認した。設定だけを別スレッドで作成し、[WebView2 のスレッド要件](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/threading-model)に従い環境とコントローラーの作成は UI スレッドに残した。層別に測定する `--layers` では設定の先読みを行わない。

### 測定上の限界

[外部計測](../tests/lite/perf/run.mjs)の起点はプロセスの起動要求、React 検出はホストが `.app` の存在を確認した時点、描画はその後 2 回目の requestAnimationFrame の通知まで。物理画面への出力時刻は測っていない。検出を再試行する間隔は Lite が 15 ms、Electron が 80 ms で、実際の DOM 生成時刻と検出時刻には差が生じ得る。

両版とも描画計測の後にページの performance.now() を取得し、外部の経過時間から引いて読み込み開始を推定した。応答の転送時間を含む。参考として、読み込み開始から最初のコンテンツ描画（FCP）までは新旧 Lite とも中央値 220 ms。Electron は 50 回中 13 回で取得時点に値がなかったため、FCP による順位付けはしていない。

## メモリと 24 タイル中 2 タイル表示時の負荷

[デモ画面のメモリ](gap-ui.jsonl)は各 3 回起動し、React 検出から 3 秒後に測った。タイル表示では表の順と逆順で各 1 回起動し、24 枚から 2 枚に切り替えて 10 秒待った後に 60 秒 × 5 区間を測った。各条件で計 10 区間の中央値を示す。メモリは Private Bytes。WS は共有ページが重複するワーキングセットの合計。

| 条件とログ | デモ (MiB) | 2 枚 (MiB) | 2 枚 WS (MiB) | CPU 時間 (ms/分) | サイクル (百万/分) |
|---|---:|---:|---:|---:|---:|
| [変更前 Lite](gap-previous.jsonl) | 136.8 | 292.2 | 659 | 437 | 2,480 |
| [変更後 Lite](gap-lite.jsonl) | 136.4 | 292.0 | 648 | 281 | 2,440 |
| [Electron](gap-electron.jsonl) | 155.2 | 894.4 | 2,917 | 812 | 5,147 |

全区間でプロセス構成が両端で一致し、取得したのは表示中の 2 枚だけだった。変更前 Lite の 1 区間のみ 25 回、残り 29 区間は 24 回取得した。固定のローカルページを使用し、実際の X や動画再生は含まない。

変更後 Lite の CPU 時間は実行順ごとの中央値で 391、219 ms/分。Electron は 875、719 ms/分。どちらの順でも Lite は Electron より少なかった。新旧 Lite 間では 1 回目と 2 回目で順位が逆転した。[計上のばらつき](lite-accounting.md)もあり、起動処理の変更で常駐時の CPU が減ったとまでは判断できない。

## 再測定

[ビルド手順](../apps/lite/README.md)の `$lite` を使う。`$previous` は変更前の Program.cs と今回の計測コードを組み合わせた Release 実行ファイル。保存ログには集計対象の行を残し、プロセス別の PID とカウンターは省いた。

```powershell
npm run build
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --startup --previous-lite=$previous --timing --launches=50 > start.jsonl
$targets = $previous, $lite, 'electron'
foreach ($n in 0..2) {
  foreach ($i in 0..2) {
    node tests/lite/perf/run.mjs $targets[($n + $i) % 3] --graphics
  }
}
foreach ($i in 0,1,2,2,1,0) {
  node tests/lite/perf/run.mjs $targets[$i] --columns=24 --two-only
}
node tests/lite/perf/report.mjs (Get-ChildItem docs/gap-*.jsonl).FullName
```
