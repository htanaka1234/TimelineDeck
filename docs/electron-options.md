# Electron の設定を一つずつ変えた場合と Lite の比較

Windows 10.0.26300、Ryzen 7 8845HS、Electron 45.7.0、WebView2 159.0.4402.72。Electron は GPU 支援を無効にし、読み込みが完了したタイルのスピナーを停止する。この比較の時点ではレンダラーを共有していない。現在は `process-per-site` で、同じアカウントのタイルを 1 つのレンダラーにまとめる（[結果](spa-benchmark-results.md)）。変更前の設定は [計測用エントリーポイント](../tests/tile-perf.cjs)から `--variant=baseline` で再現できる。

## 採用後の実測

[新しい既定設定のログ](electron-default.jsonl)では、GPU 合成が無効で、読み込み完了後の回転は 0 個。起動は空のデッキで 50 回、タイルは 24 枚中 2 枚を表示して 60 秒ずつ 5 区間測定した。各区間で表示中の取得は合計 24 回、非表示は 0 回だった。

| 設定 | React 検出 (ms) | 描画 中央値 / p95 (ms) | Private Bytes (MiB) | CPU 時間 (ms/分) | サイクル (百万/分) |
|---|---:|---:|---:|---:|---:|
| 変更前（前回） | 674 | 1,752 / 2,108 | 1,001 | 516 | 13,894 |
| GPU 無効＋スピナー停止 | 768 | 805 / 866 | 896 | 672 | 5,625 |

描画までの中央値は最初の 10 回が 827 ms、最後が 804 ms。前回より描画までの時間とサイクル数が減り、React 検出までの時間と CPU 時間は増えた。今回は新設定を単独で測定したため、前回との比較には測定時刻や起動順の違いも含む。Windows での計測結果であり、他の OS や動画再生時の性能は未確認。

```powershell
npm run build
node tests/timeline-loads.mjs
node tests/lite/perf/run.mjs electron --columns=24 --two-only > default-two.jsonl
node tests/lite/perf/run.mjs electron --startup --frames --launches=50 > default-start.jsonl
node tests/lite/perf/report.mjs default-two.jsonl default-start.jsonl
```

## 採用前の比較

以下の「現行 Electron」は比較時点の旧設定を指す。`--electron-comparison` は当時の 5 条件を再現する。

### 連続起動と空の画面

[起動ログ](options-start.jsonl)は各条件 50 回。各周で先頭を一つずつずらし、毎回新しいプロファイルでタイルのないデッキを起動した。起点はプロセスの起動要求。React は `.app` の検出、描画はその後 2 回目の requestAnimationFrame までの累計時間。モニターへの出力時刻は測っていない。[空の画面のメモリ](options-ui.jsonl)は別に各 3 回起動し、React 検出の 3 秒後に測った Private Bytes の中央値。

| 条件 | React 中央値 / p95 (ms) | 描画 中央値 / p95 (ms) | 描画 最初 → 最後の 10 回の中央値 (ms) | 空画面 (MiB) |
|---|---:|---:|---:|---:|
| 現行 Electron | 674 / 709 | 1,752 / 2,108 | 1,724 → 2,069 | 251 |
| スピナー停止 | 669 / 690 | 1,746 / 2,092 | 1,698 → 2,074 | 248 |
| GPU 無効 | 683 / 716 | 729 / 764 | 732 → 731 | 155 |
| レンダラー上限 2 | 675 / 706 | 1,751 / 2,091 | 1,717 → 2,051 | 252 |
| Lite、GPU 無効 | 856 / 877 | 897 / 922 | 906 → 898 | 135 |

この端末では GPU 無効の Electron が描画まで最速だった。現行版の React 検出は最初の 10 回が 678 ms、最後が 674 ms で、後半に延びたのは検出後の待ち時間だった。空の画面ではタイルのスピナーやタイル用レンダラーはまだない。24 枚の読み込み完了時間はこの表に含まない。

### 24 タイル中 2 タイルを表示

各条件で新規起動し、同一のローカルページを 24 枚読み込ませた。2 枚に切り替え、残りが停止してから 10 秒待ち、60 秒ずつ連続 5 区間の中央値を取った。全 25 区間で表示中の 2 枚から合計 24 回ずつ取得し、非表示からの取得は 0 回。実際の X や動画の負荷は含まない。

| 条件とログ | プロセス総数 | Private Bytes (MiB) | WS 合計 (MiB) | CPU 時間 (ms/分) | サイクル (百万/分) |
|---|---:|---:|---:|---:|---:|
| [現行 Electron](options-baseline.jsonl) | 28 | 1,001 | 2,852 | 516 | 13,894 |
| [読み込み完了後にスピナーを停止](options-spinner.jsonl) | 28 | 1,000 | 2,870 | 734 | 6,203 |
| [GPU 支援を無効化](options-software.jsonl) | 28 | 894 | 2,876 | 953 | 12,481 |
| [レンダラー上限を 2 に指定](options-limit.jsonl) | 28 | 1,012 | 2,833 | 1,125 | 13,708 |
| [Lite、GPU 無効](options-lite.jsonl) | 8 | 297 | 670 | 250 | 1,969 |

メモリと CPU は子孫を含むプロセス全体の合計。全区間で開始時と終了時のプロセス構成が一致した。WS は共有ページが重複する。各条件につき 1 回の起動で表の順に測ったため、時間帯や起動ごとのばらつきも含む。

- スピナー停止時だけ Electron の実行中の回転が 24 個から 0 個になった。5 区間平均で React 画面のレンダラーは 5,375 → 2,516 百万サイクル/分、GPU プロセスは 6,435 → 1,401 百万サイクル/分。両プロセスの CPU 時間はそれぞれ 141 → 269、44 → 128 ms/分に増えた。[前回の同一プロセスでの切り替え試験](lite-accounting.md)でも、両プロセスでサイクル数の減少と CPU 時間の増加が同時に起きた。
- GPU 無効時だけ GPU 合成が `disabled_software` に変わった。Private Bytes は 107 MiB 減ったが、WS 合計には同様の減少はない。
- `--renderer-process-limit=2` の設定値を確認した。24 タイルの WebContents の OS プロセス ID は全条件の Electron で 24 種類あり、指定しても集約されなかった。分離設定は変えていない。CPU 時間の差をレンダラー削減の影響とは判断できない。
  - 追記: 公式 SPA を読み込む 14 タイルの構成では、同じ指定でレンダラーが 16 個から 4 個に減った。この試験ページの結果は実際の利用に当てはまらない。[公式 SPA での測定結果](spa-benchmark-results.md)を参照。

この端末の CPU 時間は 15.625 ms 刻みで、[同じ計算量でも処理を分割すると計上時間が変化した](lite-accounting.md)。今回も各指標を別々に示す。サイクル数から CPU 時間や消費電力は推定していない。

## 再現手順

[ビルド手順](../apps/lite/README.md)の `$lite` を使用。計測は順に実行する。保存ログは必要な行を抜粋し、プロセス別の情報は PID を除いて役割ごとの差分を残した。

```powershell
npm run build
foreach ($v in 'baseline','spinner','software','limit') {
  node tests/lite/perf/run.mjs electron --variant=$v --columns=24 --two-only > "$v.jsonl"
}
node tests/lite/perf/run.mjs $lite --software --columns=24 --two-only > lite.jsonl
node tests/lite/perf/run.mjs $lite --startup --electron-comparison --launches=50 > start.jsonl
$variants = 'baseline','spinner','software','limit','lite'
foreach ($n in 0..2) {
  foreach ($i in 0..4) {
    $v = $variants[($i + $n) % 5]
    if ($v -eq 'lite') {
      node tests/lite/perf/run.mjs $lite --software --graphics > "ui-$v-$n.jsonl"
    } else {
      node tests/lite/perf/run.mjs electron --variant=$v --graphics > "ui-$v-$n.jsonl"
    }
  }
}
node tests/lite/perf/report.mjs (Get-ChildItem docs/options-*.jsonl).FullName
```
