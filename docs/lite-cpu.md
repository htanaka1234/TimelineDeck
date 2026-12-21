# Lite の 2 タイル表示で続いていた再描画

Lite の CPU 時間は、同じ端末で変更前の 656 ms/分から変更後の 422 ms/分へ 36% 減った。更新頻度、休止条件、GPU 設定は変えていない。

## 原因の切り分け

React は各列に読み込み中のマークを置き、CSS で無期限に回転させていた。WebView2 の子ウィンドウを重ねても React 側ではアニメーションが続く。24 タイル中 2 タイルだけを表示した状態で、実際に 24 個が動いていた。

[同じプロセス内での比較](cpu-probe.jsonl)では、変更前の Lite で 2 タイル表示を維持し、30 秒ごとに回転あり、なし、なし、ありの順で測った。回転を止めるときだけ `.column .web .spinner` のインラインスタイルに `animation: none` を指定し、再開時には指定を外した。各区間の直前に `document.getAnimations()` で対象を数えた。

| 30 秒の区間 | 回転中のマーク（個） | CPU 時間（ms） | CPU サイクル（百万） | 取得数 |
|---|---:|---:|---:|---:|
| 1 | 24 | 938 | 6,358 | 12 |
| 2 | 0 | 500 | 2,346 | 12 |
| 3 | 0 | 313 | 1,546 | 12 |
| 4 | 24 | 484 | 5,464 | 12 |

回転を止めた 2 区間の合計で CPU サイクル数は約 67% 少なかった。再開後も CPU 時間のばらつきは大きい。前の XAML 版にも同じ CSS があり、[前回](lite-device.md)の増加分のすべてが回転やソフトウェア描画に起因するとは判断できない。

変更後は Lite が各タイルのナビゲーション成功を確認してから、既存の loading シグナルを React に送る。Lite でのみ `hideLoadedPlaceholder` を有効にし、読み込み完了後は列のスピナーを描画しない。設定やエラー表示は維持した。実画面テストは 4 タイルの読み込み後にスピナーが残っていないことを確認する。24 タイル試験でも計測直前のアニメーションは 0 個だった。

## 5 分間の比較

Windows 10.0.26300 x64、Ryzen 7 8845HS、1280 × 680、倍率 100%。WebView2 159.0.4402.72、Electron 45.7.0。各版とも共通のローカル投稿を 24 タイルすべてに表示した後、2 タイルだけを表示して 10 秒待ち、60 秒ずつ 5 回測定した。版ごとに別時間帯の測定で、各列はプロセスツリー全体の中央値。旧 Lite と Electron の測定中には別のビルドも一部重なった。

| 指標 | [変更前 Lite](cpu-base.jsonl) | [変更後 Lite](cpu-lite.jsonl) | [Electron](cpu-electron.jsonl) |
|---|---:|---:|---:|
| CPU 時間、ms/分 | 656 | 422 | 203 |
| CPU 時間の最小〜最大、ms/分 | 562〜922 | 312〜594 | 109〜359 |
| CPU サイクル、百万/分 | 11,402 | 2,561 | 11,530 |
| Private Bytes、MiB | 306 | 300 | 1,003 |
| ワーキングセット合計、MiB | 683 | 675 | 2,875 |
| プロセス数 | 8 | 8 | 28 |
| 取得数/分 | 24 | 24 | 24 |
| 非表示タイルの取得数 | 0 | 0 | 0 |

主指標の CPU 時間は Electron の方が少ない。前回の Electron は 609 ms/分で、今回とは差が大きい。今回追加した QueryProcessCycleTime の計測値は CPU 時間と順位が異なる。両者は別のカウンターで、サイクル数は処理の切り分けに使い、時間や消費電力には換算していない。計測の両端でプロセス構成が変わった区間はどちらの集計からも除外する。今回は全区間が有効。ワーキングセットには共有ページの重複がある。

## 起動の再確認

[今回の起動ログ](cpu-start.jsonl)では primary が Lite、comparison が Electron。毎回新しいデータ領域を使い、組ごとに順番を反転した。プロセス起動から React の .app 検出までを各 50 回測った。画面への最終出力時刻は含まない。

| 指標 | [前回 Lite](device-new50.jsonl) | 今回 Lite | 今回 Electron |
|---|---:|---:|---:|
| 中央値 | 1,063 ms | 1,064 ms | 757 ms |
| p95 | 1,101 ms | 1,108 ms | 779 ms |
| 最初の 10 回の中央値 | 1,063 ms | 1,073 ms | 763 ms |
| 最後の 10 回の中央値 | 1,069 ms | 1,054 ms | 757 ms |

起動時間は前回と同水準で、連続起動による大幅な増加も見られなかった。今回も全組で Electron が速かった。

## 再現手順

[ビルドと起動](../apps/lite/README.md)で用意した `$lite` を使う。CPU 計測と起動計測は別々に実行する。保存ログは集計に必要な行を残し、個々のプロセス ID は除いた。

```powershell
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --columns=24 --two-only
node tests/lite/perf/run.mjs electron --columns=24 --two-only
node tests/lite/perf/run.mjs $lite --startup --compare=electron --launches=50
node tests/lite/perf/report.mjs docs/cpu-base.jsonl docs/cpu-lite.jsonl docs/cpu-electron.jsonl docs/cpu-start.jsonl
```
