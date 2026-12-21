# Native AOT 化後の CPU と起動の再比較

## 前回の増加はどこで起きたか

[前回の試験](lite-controller.md)の生ログから、プロセスツリーの先頭にある Lite.exe と残りの子プロセスを分けた。[計測器](../tests/lite/perf/metrics.mjs)は起動したプロセスから順に子孫を列挙する。各区間の開始と終了で PID と生成時刻を照合した。ログにはホストの差分も保存した。区間を 60 秒に換算し、内訳の和が合計になるよう、ここだけは各 10 区間の算術平均を使った。

| 対象 | CPU 時間 ms/分 | ホスト | 子プロセス | CPU サイクル 億/分 | ホスト | 子プロセス |
|---|---:|---:|---:|---:|---:|---:|
| [AOT 化前](cpu-aot-old-previous.jsonl) | 464.0 | 17.2 | 446.8 | 25.43 | 2.04 | 23.39 |
| [AOT 化後](cpu-aot-old-lite.jsonl) | 595.2 | 23.4 | 571.8 | 27.87 | 1.77 | 26.09 |

CPU 時間増加分の約 95% は WebView2 側に集中し、C# ホストのサイクル数は減少した。AOT 化後の CPU 時間の中央値は 1 セット目 859、2 セット目 359 ms/分で、新旧の順位が逆転している。前回のログでは各子プロセスの役割を記録していない。個々の内部処理や AOT との因果関係までは確定できない。[CPU 時間の計上単位](lite-accounting.md)も考慮し、今回はサイクル数と取得回数を併記する。

## Lite で変えた処理

1. [ゲスト](../packages/guest/src/guest.ts)は各タイルの読み込み時刻に依存していた毎秒の新着確認を、次の秒境界から開始する。初回の待ち時間は最大 1 秒。表示中のタイルでタイマーや描画のタイミングが重なりやすくなる。取得直前のホストによる表示確認は維持した。
2. [更新中に元の表示を保持する要素](../packages/guest/src/timeline-cover.ts)を作るたびに、全 CSS を再解析していた。現在のルールを毎回読み、文字列が同じ場合に限り解析済みのスタイルシートを再利用する。非表示で休止するときは参照を解放する。CSSOM の insertRule による変更を含めて[実画面で検証](../apps/lite/Verify.cs)した。
3. 新着更新後、位置と高さなどが連続 2 回一致した場合、表示復元の 400 ms 前と復元時に再確認する。静止している通常の更新では、開始から復元までの確認が約 9 回から約 4 回になる。スクロール補正中の 65 ms 間隔、最低 1450 ms の待ち時間、400 ms の安定確認、最後の描画後の検査は維持した。途中の変化を検出するまでの時間は長くなる場合がある。

最初の 2 変更だけの試作では、[変更前](cpu-aot-base.jsonl)と[試作](cpu-aot-new.jsonl)の 10 区間の中央値が 352 → 359 ms/分、22.36 → 21.40 億サイクル/分。CPU 時間も減ったとは言えず、3 番目を加えた。各変更の効果は独立には測っていない。

## 起動

Windows 10.0.26300、Ryzen 7 8845HS、WebView2 159.0.4402.72、Electron 45.7.0。GPU 支援は無効。読み込み後のスピナー停止も維持した。[Electron の起動試験](../tests/tile-perf.cjs)はウィンドウと React の検出間隔を 80 ms から Lite と同じ 15 ms に変更した。通常のテストの既定値は変更していない。両方とも .app の検出後、requestAnimationFrame が 2 回進むまでを外部から計測する。実際の画面出力時刻ではなく、タイマー精度、検出開始時点、IPC などの差は残る。

[起動ログ](cpu-aot-start.jsonl)は各 50 回、先頭を順送りし、新規のデータ領域を使用した。1280 × 680、倍率 100%、全回でデモ投稿 23 件。previous は今回の変更前の Native AOT 版、lite は変更後。メモリは別に[デモ画面](cpu-aot-ui.jsonl)を各 3 回起動し、React 検出の 3 秒後に測定した。

| 条件 | React 中央値 ms | 描画中央値 ms | 描画 p95 ms | 描画 最初 → 最後の 10 回の中央値 ms | Private Bytes 中央値 MiB |
|---|---:|---:|---:|---:|---:|
| 変更前 Lite | 697 | 748 | 779 | 753 → 770 | 133.61 |
| 変更後 Lite | 695 | 748 | 785 | 757 → 751 | 133.00 |
| Electron | 703 | 778 | 809 | 779 → 800 | 159.43 |

同じ周で変更後 Lite の描画が Electron より早かったのは 50 回中 43 回。新旧の Lite はどちらも Native AOT で、デモ起動時はタイル内の新着処理を実行しない。

## 24 タイル中 2 枚を表示

[共通のローカルページ](../tests/timeline-fixture.cjs)を 24 枚開き、2 枚を表示して 22 枚を休止した。10 秒待った後、60 秒ずつ 5 区間を連続測定して 1 セットとした。比較ごとに順番を反転した 2 セットの中央値を示す。メモリ、CPU ともにプロセスツリー全体を集計した。CPU の値は 60 秒換算。

| 条件 | 変更前 CPU ms/分 | 変更後 CPU ms/分 | 変更前 億サイクル/分 | 変更後 億サイクル/分 |
|---|---:|---:|---:|---:|
| [以前の発行物](cpu-aot-before.jsonl)と[今回の発行物](cpu-aot-final.jsonl) | 391 | 594 | 22.17 | 19.46 |
| [旧 guest.js](cpu-aot-control.jsonl)と[新 guest.js](cpu-aot-optimized.jsonl)、他のファイルは同一 | 516 | 320 | 21.82 | 19.38 |
| 2 試験の全区間、各 20 件 | 476 | 422 | 22.09 | 19.38 |

最初の試験では変更前、変更後、Electron の順、追加試験では変更後、変更前、Electron の順で開始した。追加試験は今回の発行先を複製し、旧 guest.js に差し替えたものを対照とした。全ファイルをバイト比較し、ほかに差がないことを確認した。

両試験でサイクル数は減った。CPU 時間の方向は試験間で逆転しており、全 20 区間の中央値の減少率 11.5% に対し、平均は 561 → 543 ms/分で 3.2% 減だった。サイクル数の平均は 23.66 → 21.58 億/分。ホストの平均は 1.43 → 1.37 億/分なので、削減の約 97% は WebView2 側だった。連続区間は独立した試行ではなく、この端末での削減率を保証することはできない。

変更前の 1 区間だけが 25 回取得で、残りの Lite はすべて 24 回だった。その区間と対応する変更後の区間を両方除いた各 19 区間の中央値でも 484 → 422 ms/分、22.88 → 18.96 億サイクル/分だった。

### Electron との比較

[初回](cpu-aot-desktop.jsonl)と[追加](cpu-aot-electronmatch.jsonl)の Electron は GPU 無効、スピナー 0、タイル用レンダラー 24 個。追加試験の逆順で Electron のログが 1 区間で途切れたため、そのセットを除外し、同一条件で 5 区間取り直した。中断理由は不明。採用した全 60 区間でプロセスの増減はなく、取得を行ったのは表示中の 2 枚のみだった。

| 対象 | 区間数 | 取得回数/分 | Private Bytes MiB | WS MiB | CPU ms/分 | 億サイクル/分 |
|---|---:|---:|---:|---:|---:|---:|
| 変更前 Lite | 20 | 24〜25 | 288.68 | 629.69 | 476 | 22.09 |
| 変更後 Lite | 20 | 24 | 290.25 | 628.07 | 422 | 19.38 |
| Electron 全区間 | 20 | 20〜24 | 885.21 | 2895.24 | 2547 | 90.80 |
| Electron 24 回取得のみ | 5 | 24 | 900.01 | 2872.75 | 609 | 55.86 |

WS は共有ページを重複計上する場合がある。Electron は初めの 3 セットで取得回数が 20 回にとどまり、CPU も増えた。取り直したセットは毎分 24 回で、[試作時の Electron](cpu-aot-electron.jsonl)も毎分 24 回だった。この変動の理由は特定できず、全区間の差をアプリ固有の差と見なすのは難しい。24 回取得した区間だけで比較しても変更後 Lite の方が低いが、測定時刻と区間数は異なる。

### 再現手順

[ビルド手順](../apps/lite/README.md)を参照。変更前の発行ディレクトリを保存してからビルドする。追加試験は新しい発行物の複製に旧 dist/guest.js だけを上書きして対照とし、新旧の順序を入れ替える。

```powershell
npm run build
node apps/lite/build.mjs
dotnet publish apps/lite/Lite.csproj -c Release
$lite = 'apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Lite.exe'
$old = '.test-sdk/cpu-aot-base/Lite.exe'
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --smoke --columns=4
node tests/lite/perf/run.mjs $lite --startup --previous-lite=$old --timing --launches=50
$targets = $old, $lite, 'electron'
foreach ($n in 0..2) {
  foreach ($i in 0..2) { node tests/lite/perf/run.mjs $targets[($n + $i) % 3] --graphics }
}
foreach ($i in 0,1,2,2,1,0) { node tests/lite/perf/run.mjs $targets[$i] --columns=24 --two-only }
node tests/lite/perf/report.mjs (Get-ChildItem docs/cpu-aot-*.jsonl).FullName
```
