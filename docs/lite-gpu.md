# Lite の GPU 支援と Electron の実機比較

この端末で複数のタイムラインを常時表示する用途には、Lite の **GPU 支援を無効のまま**にする。無効時は描画の待ちが安定し、Private Bytes と CPU 時間の中央値も有効時を下回った。別環境では `--hardware` と `--software` で同じ試験を再実行できる。

## 連続起動

[新しいデータ領域を使った 50 組](gpu-start.jsonl)では、各組で Lite 有効、Lite 無効、Electron の 3 条件を一度ずつ起動し、先頭を順送りした。いずれもプロセス開始を起点に外部から計測した。前回までの React の要素 `.app` の検出に加え、検出後に requestAnimationFrame のコールバックが 2 回進むまでの時間を測った。後者は画面の更新が進む時刻の近似で、モニターに表示された瞬間ではない。

| 時間、ms | Lite 無効 | Lite 有効 | Electron |
|---|---:|---:|---:|
| React 検出の中央値 | 1,014 | 996 | 718 |
| React 検出の p95 | 1,076 | 1,188 | 809 |
| 描画コールバック 2 回までの中央値 | 1,053 | 2,117 | 1,298 |
| 同 p95 | 1,113 | 3,023 | 1,857 |
| 同 最初の 10 回の中央値 | 1,049 | 1,453 | 913 |
| 同 最後の 10 回の中央値 | 1,048 | 2,928 | 1,795 |

Lite の GPU 有効と Electron では React 検出後の待ちが伸びた。無効時は React の検出が有効時より約 17 ms 遅い一方、描画コールバックまでの中央値は約 1.06 秒短い。各条件を交互に試しているため、どのアプリの起動が遅延を蓄積させたかはこの試験から特定できない。

続けて[条件ごとにデータ領域を再利用した 20 組](gpu-reuse.jsonl)でも測った。初回は空の領域で、その 1 回も表に含む。

| 時間、ms | Lite 無効 | Lite 有効 | Electron |
|---|---:|---:|---:|
| React 検出の中央値 | 1,036 | 977 | 740 |
| 描画コールバック 2 回までの中央値 | 1,085 | 3,534 | 2,223 |
| 同 最初の 10 回の中央値 | 1,099 | 3,353 | 2,122 |
| 同 最後の 10 回の中央値 | 1,057 | 3,666 | 2,318 |

試験後に [Direct3D 11 単体の診断](../tests/lite/perf/device.ps1)を行うと、ハードウェアデバイスの作成は 3,143、3,015 ms、WARP は 5、4 ms だった。[以前の再測定](lite-device.md)ではハードウェアで 496、488 ms だった。新規領域と再利用の試験は時系列で続いているため、表の差を再利用の影響とは断定できない。

## 測定条件

Windows 10.0.26300 x64、Ryzen 7 8845HS、電源プラン Codex CPU Idle Diagnostic、表示領域 1280 × 680、倍率 100%。WebView2 159.0.4402.72、Electron 45.7.0。main の f6ae016 と作業中の変更を使用した。OS やドライバーの設定は変更していない。

Lite の両条件では、AppWindow と WebView2 コントローラーを直接使い、読み込み完了後はスピナーを外す。`--hardware` は WebView2 の標準設定、`--software` は `--disable-gpu` を WebView2 に渡す。両条件ともレンダラープロセス数の目安は 2。Electron は通常の試験設定を使用した。

[描画の診断](gpu-graphics.jsonl)は性能測定とは別に各 3 回行った。Lite の WebGL レンダラーは有効時が AMD Radeon 780M、無効時が Microsoft Basic Render Driver だった。Electron では GPU 合成が有効だった。これは設定が反映されたことの確認で、個々の描画処理の GPU 使用率は測っていない。

## メモリと 2 タイル表示の CPU 時間

デモ単体は起動直後の React 検出から 3 秒後、描画の診断を実行する前にメモリを測った。各 3 回の中央値。2 タイル試験はローカルの 24 タイルを全表示した後、2 タイルに絞って 10 秒待ち、60 秒ずつ連続 5 区間測った。GPU 有効、Electron、GPU 無効の順に別々に実行した。以下はプロセスツリー全体の中央値と CPU 時間の範囲。

| 指標 | [Lite 無効](gpu-off.jsonl) | [Lite 有効](gpu-on.jsonl) | [Electron](gpu-electron.jsonl) |
|---|---:|---:|---:|
| デモの Private Bytes、MiB | 145 | 243 | 244 |
| デモのワーキングセット、MiB | 438 | 453 | 440 |
| 2 タイルの Private Bytes、MiB | 300 | 408 | 1,048 |
| 2 タイルのワーキングセット、MiB | 669 | 671 | 3,062 |
| CPU 時間、ms/分 | 375 | 500 | 359 |
| CPU 時間の最小〜最大、ms/分 | 312〜734 | 359〜953 | 141〜406 |
| CPU サイクル、百万/分 | 2,361 | 3,055 | 13,069 |
| プロセス数 | 8 | 8 | 28 |

全 15 区間で表示中の 2 タイルから計 24 回ずつ取得し、非表示の 22 タイルは取得 0 回。プロセスの入れ替わりはなかった。Lite はどちらも計測直前の読み込みアニメーションが 0 個だった。

無効時は有効時より 2 タイルの Private Bytes が 108 MiB 少ない。ワーキングセットの差は約 2 MiB で、実際に常駐するメモリが 108 MiB 減ったとは言えない。ワーキングセットの合算には共有ページの重複がある。GPU 専用メモリは別途計測していない。

CPU 時間は無効時が有効時より 25% 少なかった。Electron との中央値の差は約 16 ms/分で、各条件の測定範囲は重なっている。CPU サイクル数は補助指標で、CPU 時間や消費電力には換算していない。実際の X、動画再生、高速スクロール、他の GPU は未検証。

## 再現手順

[ビルド手順](../apps/lite/README.md)の `$lite` を使用する。計測中は別の試験を走らせず、ウィンドウを操作しない。GPU 診断は 3 回ずつ先頭を順送りした。2 タイルの無効条件は測定時の既定設定で、下記では同じ設定を明示している。現在は両アプリとも GPU 支援が既定で有効。保存ログからは個別プロセスの ID と測定前後の明細を除いた。

```powershell
node tests/lite/perf/run.mjs $lite --hardware --columns=24 --two-only
node tests/lite/perf/run.mjs electron --columns=24 --two-only
node tests/lite/perf/run.mjs $lite --software --columns=24 --two-only
node tests/lite/perf/run.mjs $lite --graphics --hardware
node tests/lite/perf/run.mjs $lite --graphics --software
node tests/lite/perf/run.mjs electron --graphics
node tests/lite/perf/run.mjs $lite --startup --gpu-comparison --launches=50
node tests/lite/perf/run.mjs $lite --startup --gpu-comparison --reuse --launches=20
pwsh -NoProfile -File tests/lite/perf/device.ps1
node tests/lite/perf/report.mjs docs/gpu-start.jsonl docs/gpu-reuse.jsonl docs/gpu-off.jsonl docs/gpu-on.jsonl docs/gpu-electron.jsonl
```
