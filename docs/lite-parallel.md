# Lite の起動処理と新しい既定設定の Electron

Windows 10.0.26300、Ryzen 7 8845HS、WebView2 159.0.4402.72、Electron 45.7.0。全条件で GPU 支援を無効にし、読み込み後はスピナーを停止した。[Electron の新しい既定設定](electron-options.md)にはレンダラー数の制限を加えていない。

## 連続起動

[150 回の起動ログ](parallel-start.jsonl)。新旧 Lite と Electron を 1 回ずつ起動し、先頭を毎回ずらして 50 周した。プロファイルは毎回新規、OS キャッシュはそのまま。ウィンドウは 1280 × 680、倍率 100%。起動要求から空のデッキの React ルート検出までと、その後 2 回目の requestAnimationFrame までを測った。後者は描画の目安で、物理画面への出力や投稿の取得完了は含まない。

| 条件 | React 中央値 / p95 (ms) | 描画 中央値 / p95 (ms) | 描画 最初 → 最後の 10 回の中央値 (ms) |
|---|---:|---:|---:|
| 変更前 Lite | 1,022 / 1,052 | 1,068 / 1,104 | 1,088 → 1,043 |
| 変更後 Lite | 890 / 932 | 922 / 984 | 953 → 921 |
| Electron | 731 / 763 | 778 / 817 | 793 → 762 |

同じ周で比較すると、変更後の Lite は React 検出、描画ともに 50 周中 49 周で変更前を上回った。周ごとの描画短縮量の中央値は 128 ms。各条件の中央値の差は 146 ms だった。

### 短縮できた箇所

[起動処理](../apps/lite/Program.cs)で AppWindow を作成し、親ハンドルが使える段階で WebView2 コントローラーの作成を開始した。完了を待つ間にタイトル、寸法、終了処理を設定してウィンドウを表示する。各層のメモリを個別に測る `--layers` だけは従来どおり順に初期化する。

Lite 内部の時計で、環境の準備完了を確認してコントローラー作成に進む時点は中央値で 222 → 82 ms、ブラウザー準備完了は 604 → 479 ms。両時点の間隔は 382 → 397 ms で、主な短縮要因は作成開始の前倒しだった。ウィンドウ表示処理の完了自体は 212 → 236 ms になった。

デッキはバックグラウンドで UTF-8 のまま JsonSerializer に渡し、React との初回通信に使うシリアライザーを起動中に初期化する。文書読み込み完了から React 検出までは 159 → 150 ms。個々の変更による寄与は分離していない。

## メモリと 24 タイル中 2 タイル表示時の負荷

[空の画面](parallel-ui.jsonl)は各 3 回、React 検出の 3 秒後に測定した。タイルの試験は表の順と逆順で各 1 回ずつ新規起動し、24 枚から 2 枚に切り替えて 10 秒待ち、60 秒ずつ 5 区間を測った。表は各指標の中央値で、タイル表示時は 10 区間をまとめた。対象は子孫を含む全プロセス。メモリは Private Bytes を使用し、共有ページが重複するワーキングセット（WS）も併記した。

| 条件とログ | 空画面 (MiB) | 2 枚表示 (MiB) | 2 枚表示 WS (MiB) | CPU 時間 (ms/分) | サイクル (百万/分) |
|---|---:|---:|---:|---:|---:|
| [変更前 Lite](parallel-previous.jsonl) | 140.0 | 299.2 | 668 | 344 | 2,297 |
| [変更後 Lite](parallel-lite.jsonl) | 140.5 | 298.3 | 673 | 375 | 2,273 |
| [Electron](parallel-electron.jsonl) | 158.7 | 901.1 | 2,920 | 695 | 5,548 |

30 区間すべてで表示中の 2 枚が合計 24 回取得し、非表示は 0 回。プロセス構成は区間両端で一致した。固定のローカルページを使用し、実際の X や動画再生は含まない。

CPU 時間の中央値は 1 回目と 2 回目で変更前 Lite が 328 → 516、変更後 Lite が 516 → 234、Electron が 609 → 781 ms/分。Lite 同士では順位が入れ替わる。10 区間の CPU 時間の平均は順に 420、400、748 ms。変更後の Lite は Electron より両指標とも小さいが、[CPU 時間の計上特性](lite-accounting.md)と試行ごとの変動を考慮すると、今回の変更による常駐時の CPU 負荷の増減は断定できない。

## 再測定

[ビルド手順](../apps/lite/README.md)の `$lite` と、変更前の Release 出力一式を別フォルダーに保存した実行ファイル `$previous` を使う。起動ログの stages は Lite 内部の時計による累積時刻。保存ログからは個別 PID とプロセス別のカウンターを除いた。

```powershell
npm run build
node tests/lite/perf/run.mjs $lite --verify
node tests/lite/perf/run.mjs $lite --startup --previous-lite=$previous --launches=50 > start.jsonl
$targets = $previous, $lite, 'electron'
foreach ($i in 0,1,2,2,1,0) {
  node tests/lite/perf/run.mjs $targets[$i] --columns=24 --two-only
}
foreach ($n in 0..2) {
  foreach ($i in 0..2) {
    node tests/lite/perf/run.mjs $targets[($n + $i) % 3] --graphics
  }
}
node tests/lite/perf/report.mjs (Get-ChildItem docs/parallel-*.jsonl).FullName
```
