# Lite の連続起動で増えていた待ち時間

前回の Lite では、窓と環境が用意できてから WebView2 コントローラーが使えるまでの待ちが、最初の 10 回と最後の 10 回で約 1.7 秒増えた。Windows App SDK の AppWindow に直接コントローラーを載せ、WebView2 の GPU 支援を無効にすると、同じ区間が約 0.39 秒で安定した。

## どこで待っていたか

各区間の中央値を ms で示す。前回は XAML 版同士、今回は新しい Lite と Electron を交互に起動した。いずれも各版 50 回で、組ごとに順番を反転した。前回と今回では相手が違うので同じ負荷の試験とは限らない。

| 区間 | 前回の最初 10 回 | 前回の最後 10 回 | 今回の最初 10 回 | 今回の最後 10 回 |
|---|---:|---:|---:|---:|
| プロセス開始から React の検出まで | 2,462 | 4,147 | 1,063 | 1,069 |
| 窓・環境準備後のコントローラー待ち | 1,717 | 3,422 | 386 | 382 |
| コントローラー準備から React の検出まで | 233 | 232 | 249 | 265 |

[前回のログ](two-pair.jsonl)と[今回のログ](device-new50.jsonl)の primary が各時点の Lite。待ちは browser から window と environment の遅い方を引いた値。前回は窓の準備と初期化が重なる。React の検出は DOM に .app が現れた時点で、実画面への描画完了を保証しない。

### 切り分け

1. [前回のプロファイル再利用試験](lite-startup.md)でも遅延が続いた。今回、[変更前をさらに 6 回](device-old6.jsonl)測ると起動中央値は 4,891 ms で、うちコントローラー待ちが 4,084 ms だった。この 6 回では既に遅く、さらに増える傾向は再現しなかった。
2. WebView2 を作成する前の XAML の空窓だけでホストのカーネル CPU 時間が約 4.5 秒増えた。WebView2 の GPU プロセスでも約 4.6 秒を記録した。両者は並行して動くため合算できない。WebView2 だけで GPU を無効にしてもホストの待ちが残った。
3. [独立した診断](../tests/lite/perf/device.ps1)では、DXGI ファクトリ作成は 17 ms、Direct3D 11 のハードウェアデバイス作成は 4,271、4,261 ms、そのうちカーネル CPU 時間は 4,250、4,234 ms。ソフトウェアの WARP では 5、3 ms。Lite や WebView2 を起動しなくても同程度の遅延が発生した。WARP は診断用の比較対象で、Lite の描画方式を WARP に固定してはいない。
4. XAML を外すと GPU を既定設定に戻しても DOM は約 1 秒で検出できた。ただし GPU プロセスのカーネル CPU 時間は約 4.7 秒に達した。通常起動でも計測時でも Lite の WebView2 には既定で `--disable-gpu` を渡す。動画やスクロールなど描画負荷の高い場面では CPU 使用量が増える可能性がある。

この測定時にはハードウェア描画の初期化に大きな遅延があった。前回の連続試験中には Direct3D 単体を測っておらず、遅延が増えた原因は未確定。OS、ドライバー、電源設定は変更していない。

### 後日の再測定

別途共有された測定では、物理ディスプレイを接続しないまま同じ device.ps1 を実行し、ハードウェアは 496、488 ms、WARP は 4、3 ms だった。約 4.26 秒をこの端末の固定費とはみなせない。短縮した理由も未確定。

さらに毎回新しいプロセスを起動して順番を入れ替えた比較では、各 3 回の中央値が既定で 323.25 ms、Radeon 780M を明示指定して DXGI 出力ありで 322.92 ms、出力なしで 321.99 ms だった。既定でも Radeon 780M が選ばれており、明示指定による改善は確認できなかった。いずれも Direct3D 11 のデバイス作成を測った値で、以下の Lite の起動計測とは別の試験である。

## Electron との比較

Windows 10.0.26300 x64、Ryzen 7 8845HS、Radeon 780M、電源プラン Codex CPU Idle Diagnostic。表示領域 1280 × 680、倍率 100%。WebView2 159.0.4402.72、Electron 45.7.0。main の f6ae016 に作業中の変更を含む。デモ投稿を使い、OS キャッシュは消去していない。

| 起動条件 | Lite | Electron |
|---|---:|---:|
| 新規領域 50 回、中央値 | 1,063 ms | 751 ms |
| 新規領域 50 回、p95 | 1,101 ms | 770 ms |
| 専用領域を再利用、初回を除く 11 回の中央値 | 1,045 ms | 760 ms |

新規領域では全 50 組で Electron が先に起動した。Lite の p95 は Electron の約 143% で、[L02 の目標](lite-plan.md)である 110% 以内には未達。[参照保持の修正前に測った再利用のログ](device-reuse12.jsonl)では初回のみ空の領域を使い、以降は版ごとにその領域を使い続けた。

## 2 タイル表示への影響

24 タイルを開き、2 タイルだけを表示して 10 秒後から 60 秒ずつ 5 区間測定した。プロセスツリーの中央値を示す。全区間で毎分 24 回取得し、非表示タイルの取得は 0 回だった。

| 指標 | [今回の Lite](device-two.jsonl) | [前回の Lite](two-lite.jsonl) | [前回の Electron](two-electron.jsonl) |
|---|---:|---:|---:|
| Private Bytes | 303 MiB | 484 MiB | 1,038 MiB |
| CPU 時間、ms/分 | 750 | 516 | 609 |
| CPU 最小〜最大、ms/分 | 391〜1,016 | 297〜594 | 141〜1,187 |

メモリ使用量は下がったが、CPU 時間の中央値は増えた。今回の起動比較と異なり、ここでの Electron は過去の同条件の記録。今回の最初の 2 区間は別プロセスでプロジェクトの検査も実行した。区間ごとのばらつきもあり、増加分のすべてをソフトウェア描画に帰属できない。

実画面では設定、デモ投稿、100%・125% の配置と重なり、タイル中央の入力先、別窓へ移した後のスクロールと入力値を検証した。開発中に 24 タイルから 2 タイルへの切り替えで異常終了とタイムアウトが発生した。UI と各タイルが CoreWebView2 の参照を保持するように変更し、4・24 タイルの全表示、2 タイル表示、非表示、復帰を再確認した。異常終了の直接原因は未確定。

## 再現

[ビルド手順](../apps/lite/README.md)の `$lite` を使う。各ログでは primary が Lite、comparison が Electron。

```powershell
pwsh -NoProfile -File tests/lite/perf/device.ps1
node tests/lite/perf/run.mjs $lite --startup --compare=electron
node tests/lite/perf/run.mjs $lite --startup --compare=electron --reuse --launches=12
node tests/lite/perf/run.mjs $lite --startup --hardware --launches=3
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --smoke
node tests/lite/perf/run.mjs $lite --columns=24 --two-only
node tests/lite/perf/report.mjs docs/device-old6.jsonl docs/device-new50.jsonl docs/device-reuse12.jsonl docs/device-two.jsonl
```
