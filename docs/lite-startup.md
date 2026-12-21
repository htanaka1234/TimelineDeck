# Lite の起動と 2 タイル表示の追加比較

24 タイルのうち 2 タイルを表示した状態で、Lite の CPU 時間は変更前より 44%、今回の Electron より 15% 少なかった。起動は変更前後を対にして測ると中央値で 33 ms 短縮した。ただし連続起動中の遅延増加のほうが大きく、[前回](lite-optimized.md)より速く起動できるとは言えない。

## 2 タイル表示

Windows x64、1280 × 680、同じローカル投稿を使用。全タイルを一度表示し、2 タイルに絞って 10 秒後から連続 5 区間を各 60 秒測った。前回のように区間ごとに表示数を切り替えない。プロセスツリー全体の中央値を示す。

| 指標 | 変更前 Lite | 変更後 Lite | Electron |
|---|---:|---:|---:|
| CPU 時間、ms/分 | 922 | 516 | 609 |
| CPU 最小〜最大、ms/分 | 766〜2,687 | 297〜594 | 141〜1,187 |
| Private Bytes、MiB | 549 | 484 | 1,038 |
| プロセス数 | 10 | 8 | 28 |
| 表示タイルの取得数/分 | 24 | 24 | 24 |
| 非表示タイルの取得数 | 0 | 0 | 0 |

変更前の最初の区間のみ 25 回取得した。残りの区間は全版とも 24 回。各版の計測は別時間帯で、特に Electron のばらつきが大きい。実際の X、複数アカウント、消費電力は未測定。

Lite の描画プロセス数の目安を 4 から 2 に変更した。共有により、重いページや描画プロセス障害が別タイルに及ぶ可能性がある。更新時にスクロールが動いていない場合、レイアウトの再確認間隔を最大 200 ms に延ばした。スクロールの補正中や表示直前は間隔を短く保つ。Lite が処理しない定期通知をページ内で除外した。各変更の寄与は個別には測っていない。

## 起動

WinUI の起動中に環境を作成し、窓を表示する前に WebView2 の初期化を開始する。初期デッキをバックグラウンドで読み、環境情報のログ出力を画面検出後に移した。所要時間はプロセス起動から React の初期画面検出まで。変更後はウィンドウの準備とコントロール初期化が重なるため、ログの browser と window の差は初期化処理全体の時間ではない。

| 新規データ領域で各 50 回 | 変更前 Lite | 変更後 Lite | Electron |
|---|---:|---:|---:|
| 中央値 | 3,220 ms | 3,203 ms | 747 ms |
| p95 | 4,418 ms | 4,390 ms | 1,097 ms |

Lite は後から起動するほど遅くなったため、各版をまとめて 50 回ずつ測った最初の結果は採用しなかった。再試験は Lite の変更前と変更後を 1 組とし、組ごとに順序を反転した。50 組中 35 組で変更後が速く、組ごとの差の中央値は 32.9 ms。Electron はその後に測った。CPU 試験後にコントロールの開始位置をさらに前に移しており、起動の表は最終版での結果。

同じ専用データ領域を各版で再利用した 7 組でも、組ごとの短縮幅の中央値は 33.1 ms。初回を除く 6 回の起動中央値は変更前 4,836 ms、変更後 4,800 ms、Electron 762 ms。新規データ領域の作成だけでは遅延の増加を説明できない。ログ出力の順序変更も含むので、短縮幅を WebView2 自体の高速化とは断定できない。

## 再現と記録

[ビルド手順](../apps/lite/README.md)の `$lite` を使う。比較用バイナリは先に旧版のビルド一式を別ディレクトリへ保存し、実行ファイルのパスを `$previous` に設定する。連続起動は試行後半ほど遅くなるため、短い確認には `--launches=3` を使う。

```powershell
node tests/lite/perf/run.mjs $lite --columns=24 --two-only
node tests/lite/perf/run.mjs electron --columns=24 --two-only
node tests/lite/perf/run.mjs $lite --startup --compare=$previous
node tests/lite/perf/run.mjs electron --startup
node tests/lite/perf/run.mjs $lite --startup --compare=$previous --reuse --launches=7
node tests/lite/perf/run.mjs electron --startup --reuse --launches=7
node tests/lite/perf/report.mjs docs/two-before.jsonl docs/two-lite.jsonl docs/two-electron.jsonl docs/two-pair.jsonl docs/two-reuse.jsonl docs/two-electron-reuse.jsonl
```

対比較の primary は変更後 Lite、comparison は変更前 Lite。Electron は単独で計測した。実画面で設定、デモ投稿、別デッキからの変更拒否、100% と 125% の配置、別窓への移動時の状態保持を確認した。
