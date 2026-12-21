# 2 タイル表示の CPU 計測と新着更新

## なぜ順位が逆転したか

[前回の比較](lite-gpu.md)では、Lite と Electron の CPU 時間の中央値の差は約 16 ms/分だった。ところが各プロセスの CPU 時間の増分はこの端末ではすべて 15.625 ms の整数倍だった。前回の差はわずか 1 刻みで、5 区間の分布は重なっていた。サイクル数の差は主に Electron の画面描画に集中していた。

Windows の [GetProcessTimes](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getprocesstimes) で各プロセスのユーザー時間とカーネル時間を合計した。[QueryProcessCycleTime](https://learn.microsoft.com/en-us/windows/win32/api/realtimeapiset/nf-realtimeapiset-queryprocesscycletime) では各プロセス内の全スレッドのサイクル数を取得した。両指標とも同じプロセスツリーの区間差分を合算する。サイクル数は CPU が実行した命令数や GPU 自体のクロック数を表さない。Microsoft は [QueryThreadCycleTime](https://learn.microsoft.com/en-us/windows/win32/api/realtimeapiset/nf-realtimeapiset-querythreadcycletime) で CPU による計数方法の違いを説明し、経過時間への換算を避けるよう案内している。

### 同じ計算を短く分けた場合

[独立試験](../tests/lite/perf/accounting.ps1)では 20 万回の平方根計算を 1 ブロックとし、1 スレッドで 240 ブロックを実行した。ウォームアップ後、連続、分割、分割、連続の順に測った。分割時のみ各ブロック前に Thread.Sleep(1) を挟んだ。

| 実行方法 | スレッド CPU 時間（ms） | CPU サイクル（百万） |
|---|---:|---:|
| 連続 1 | 453.125 | 1,714 |
| 分割 1 | 281.250 | 1,730 |
| 分割 2 | 265.625 | 1,711 |
| 連続 2 | 437.500 | 1,697 |

同じ計算量でも、短い処理を繰り返すと CPU 時間の平均値が約 39% 下がり、サイクル数の平均値の差は 1% 未満だった。実行の間隔で時間の計上に差が出ることを確認した。OS 内部でどのタイミングの処理が何回計上されたかまでは未確認。

### Electron の読み込みマークを止めた場合

[診断ログ](notice-probe.jsonl)では、Electron の同じプロセス内で、WebContents のプロセス ID とアプリの GPU プロセス ID を確認した。2 タイルを表示中も、その背後の React 画面で読み込みマーク 24 個が回り続けていた。通常、回転停止、回転停止、通常の順に 30 秒ずつ測定し、各条件の 2 区間を合算した。各条件とも取得は 24 回で、非表示タイルは 0 回。変更は診断時だけで、通常の Electron の比較では回転を止めていない。

| 対象 | 通常 CPU 時間（ms） | 停止 CPU 時間（ms） | 通常 サイクル（百万） | 停止 サイクル（百万） |
|---|---:|---:|---:|---:|
| React 画面のレンダラー | 62.5 | 281.25 | 6,635 | 3,424 |
| GPU プロセス | 0 | 46.875 | 6,790 | 1,606 |
| アプリ全体 | 859.375 | 781.25 | 17,223 | 7,312 |

回転を止めると全体の CPU サイクル数は約 58% 減った。GPU プロセスでは、通常時に約 68 億サイクルを記録していても CPU 時間の差分が 0 ms だった。したがって CPU 時間だけを見て Electron の方が処理量が少ないとは判断できない。逆に、サイクル数だけから消費電力や正確な占有時間は求められない。

## Lite の変更

GPU 支援は無効のまま。新着を検出したゲストは更新前の表示を保持する要素を作り、描画後に C# へ通知する。C# はタイルがまだ表示中なら取得を許可し、非表示なら取り消す。取得後の位置補正と表示の復元はゲスト内で行う。通常の新着 1 回に必要な制御メッセージはコード上で 9 通から 2 通になった。記事の取得通信は別に数える。

さらに、ゲスト自身が追加・削除した表示保持用の要素だけが変化したときはページを再走査しない。投稿などの変化を含む場合は従来どおり処理する。位置補正中の確認間隔は 65 ms、安定時は最長 200 ms を維持した。

Lite のプロジェクトに限り .NET の [動的 PGO](https://learn.microsoft.com/en-us/dotnet/core/runtime-config/compilation#profile-guided-optimization) を無効にした。実行時に処理経路を調べて最適化する負荷を抑える狙いがある。計算量の多い機能を今後追加する場合は、最適化による利益の方が大きくなる可能性があり再評価する。

実画面で文字選択中に新着を保留し、選択解除後に 1 回だけ取得して表示を復元する動作を確認した。別窓への移動試験では更新直後の位置補正と区別するため、ホイール操作を伝えるコマンドでスクロールしてから、入力と位置の保持を検証する。

## 2 タイル表示の比較

Windows 10.0.26300 x64、Ryzen 7 8845HS、WebView2 159.0.4402.72、Electron 45.7.0。1280 × 680、100%。24 タイルをすべて表示し、2 タイルに絞って 10 秒後から 60 秒ずつ連続 5 区間測った。値はプロセスツリーの合計の中央値。各版を別の時間帯に実行した。全区間で表示中の 2 タイルから毎分 24 回取得し、非表示の 22 タイルは 0 回。プロセスの入れ替わりはなかった。

| 指標 | [変更前 Lite](notice-before.jsonl) | [変更後 Lite](notice-optimized.jsonl) | [Electron](notice-electron.jsonl) |
|---|---:|---:|---:|
| CPU 時間、ms/分 | 391 | 203 | 781 |
| CPU 時間の範囲、ms/分 | 312〜672 | 141〜359 | 250〜969 |
| CPU サイクル、百万/分 | 2,428 | 2,087 | 15,092 |
| Private Bytes、MiB | 302 | 296 | 1,017 |
| ワーキングセット合計、MiB | 672 | 672 | 2,881 |
| プロセス数 | 8 | 8 | 28 |

Lite の CPU 時間は中央値で 48%、サイクル数は 14% 減った。5 分間の合計でもそれぞれ 46%、15% 減った。時間の差をそのまま実際の処理量や省電力の改善率とは解釈しない。特に Electron は前回 359 ms/分、今回 781 ms/分と変動が大きい。ワーキングセットには共有ページの重複がある。実際の X、動画、電力は未測定。

[通信を減らした段階](notice-ipc.jsonl)では 5 分間の CPU 時間が 2,125 ms から 1,797 ms に下がったが、合計サイクル数は 1% 未満しか変わらなかった。[再走査を抑えて確認間隔を 400 ms に延ばす試作](notice-400ms.jsonl)は 2,891 ms となり、間隔を戻した。最終版は 1,156 ms だった。C# ホスト単体の 1 分あたり平均サイクル数は変更前 623 百万、通信削減時 613 百万、400 ms 試作 590 百万、最終版 194 百万。最終版での削減は主にホストに集中したが、動的 PGO だけの寄与は分離していない。

## 連続起動

[起動ログ](notice-start.jsonl)の primary が Lite、comparison が Electron。組ごとに順番を反転し、毎回新しい領域で各 50 回起動した。描画の指標はプロセス開始から React の .app 検出後に requestAnimationFrame が 2 回進むまで。モニターへの最終出力時刻は測っていない。

| 時間（ms） | [前回の Lite](gpu-start.jsonl) | 今回の Lite | 今回の Electron |
|---|---:|---:|---:|
| React 検出の中央値 | 1,014 | 1,007 | 717 |
| 描画の中央値 | 1,053 | 1,046 | 1,633 |
| 描画の p95 | 1,113 | 1,095 | 1,920 |
| 描画、最初の 10 回の中央値 | 1,049 | 1,046 | 1,370 |
| 描画、最後の 10 回の中央値 | 1,048 | 1,046 | 1,881 |

Lite の起動は前回とほぼ同じだった。Electron は React 検出が速い一方、この端末では[前回と同様](lite-gpu.md)に描画までの時間が後半に増えた。新着処理の差だけでこの現象は説明できない。

## 再現手順

[ビルド手順](../apps/lite/README.md)の `$lite` を使用する。GPU 支援は既定で無効。各計測は同時に実行しない。保存した診断ログは役割別のカウンターを残し、個別 PID を役割名に置き換えた。通常のログは集計と比較に使う行を抜粋した。

```powershell
pwsh -NoProfile -File tests/lite/perf/accounting.ps1
node tests/lite/perf/run.mjs electron --columns=24 --two-only --probe-spinners
node tests/lite/perf/run.mjs electron --columns=24 --two-only
node tests/lite/perf/run.mjs $lite --columns=24 --two-only
node tests/lite/perf/run.mjs $lite --startup --compare=electron --frames --launches=50
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --smoke
node tests/lite/perf/report.mjs docs/notice-probe.jsonl docs/notice-before.jsonl docs/notice-optimized.jsonl docs/notice-electron.jsonl docs/notice-start.jsonl
```
