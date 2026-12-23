# Cookie の初期化と WebView2 の並列作成

[前回の初回起動調査](lite-start-stages.md)で残った、文書要求を待つ間の SQL 処理と、後続 3 枚の窓作成を調べた。試験はすべて Windows x64 の一時保存先で行った。実アカウントや Electron の保存データは使用していない。

## 起動の再比較

[先に WebView2 を要求する試作](lite-early-controller.jsonl)では、一時的な非表示の親窓を使って AppWindow の作成とブラウザー起動を重ね、完了後に親を切り替えた。各 6 組の中央値で初回 T2 は直前版の 749 ms から 766 ms、再起動 T2 は 614 ms から 645 ms、4 枚表示は初回 880 → 910 ms、再起動 800 → 820 ms。採用しなかった。

[2 版の実画面計測](lite-start-sql-check.jsonl)では診断を切り、従来の 16 ms 待つ起動順を使った。初回と再起動を 15 組ずつ、同じローカル 4 列を使って交互に起動した。単位は ms、中央値 / p95（最大値）。

| 起動 | 版 | T1 | T2 | 4 枚 |
| --- | --- | ---: | ---: | ---: |
| 初回 | Lite | 133 / 165 | 760 / 846 | 903 / 974 |
| 初回 | Electron | 573 / 638 | 692 / 756 | 724 / 787 |
| 再起動 | Lite | 121 / 158 | 657 / 752 | 820 / 911 |
| 再起動 | Electron | 527 / 584 | 637 / 716 | 644 / 747 |

T1 は全 30 組で Lite が早かった。T2 は初回 2 組、再起動 7 組、4 枚は 0 組で Lite が早かった。前回 3 ms 差だった再起動 T2 も優位を再現できなかった。起動中の入力引き継ぎ、不正設定の処理、保存先の分離も通過した。

[変更前の実行ファイルを含めた 3 版比較](lite-start-sql-triple.jsonl)も同じ条件で 15 組ずつ実施した。先に起動する版を順送りした。直前版は本調査の前に退避した Lite、今回版は診断コードを追加して通常の起動順を維持した Lite。

| 起動 | 版 | T1 | T2 | 4 枚 |
| --- | --- | ---: | ---: | ---: |
| 初回 | 直前版 | 128 / 144 | 756 / 804 | 898 / 940 |
| 初回 | 今回版 | 136 / 281 | 779 / 929 | 908 / 1041 |
| 初回 | Electron | 558 / 632 | 690 / 726 | 722 / 757 |
| 再起動 | 直前版 | 124 / 133 | 616 / 682 | 788 / 815 |
| 再起動 | 今回版 | 125 / 140 | 614 / 696 | 801 / 838 |
| 再起動 | Electron | 512 / 548 | 619 / 652 | 647 / 652 |

T1 は 30 組すべてで今回版が Electron より早かったが、初回の中央値は直前版より 8 ms 遅い。再起動 T2 は 15 組中 10 組で Electron より早かった。2 版比較と逆の結果で、再起動 T2 が安定して速いとは言えない。今回版の初回 T2 と 4 枚表示は全組で Electron より遅い。初回の最初の試行も除外しなかった。

## Cookie ストアの初期化

[ネットワークサービスの記録](lite-cookie-loads.jsonl)から、既定プロファイルとアカウント用プロファイルを区別した。対象はアカウント側の Cookies データベースを開いてから、同じワーカースレッドが最初の `FinishedLoadingCookies` を報告するまで。再起動 4 回は既存データを開いて 2〜3 ms で完了し、文書要求の 84〜89 ms 前に終了していた。

| 保存先 | 回数 | Cookie 読み込み | ナビゲーションから文書要求 | Cookie 読み込み完了から文書要求 |
| --- | ---: | ---: | ---: | ---: |
| 新規、文書要求まで 105 ms 以下 | 6 | 93〜98 ms | 10〜49 ms | 0〜8 ms |
| 新規、文書要求まで 105 ms 超 | 3 | 193〜217 ms | 144〜197 ms | 約 0〜1 ms |

長い待ちを観察するため、初回を少なくとも 7 回、105 ms を超えた回が 3 件になるまで最大 15 回実行した。再起動は最初の 4 回と交互に測った。発生率の推定には使わない。うち 1 回の再起動は WebView2 内部の起動処理自体が 5 秒以上遅れており、SQL の区間とは分けた。

[ファイル変更通知を併用した追試](lite-cookie-writes.jsonl)の 5 回では、読み込みに 177〜242 ms、対象スレッドの 1 ms 以上の SQL 処理に使った CPU 時間は合計 8〜10 ms。文書要求は読み込み完了から約 1 ms 以内だった。Cookies と Cookies-journal の変更を一時フォルダーで観測した。ファイル通知の時刻はディスクへの書き込み完了時刻ではない。トレースの内部時刻は WebView2 の生成時間から合わせた概算値。プロファイルのパス、SQL 文、Cookie の値は集計に含めない。

データベースを開いたワーカー上の 1 ms 以上の処理を見ると、長かった 3 回はいずれも `CommitTransaction` が 3 件、`ExecuteWithTimeout` が 5 件。2 番目の試行で読み込みに 217 ms かかったとき、3 件のコミットだけで 58、29、26 ms、対応するスレッドの CPU 時間は計約 3 ms だった。`ExecuteWithTimeout` は処理名で、タイムアウトが起きた証拠ではない。

[Windows の I/O 追試](lite-cookie-io.jsonl)は、テスト用 WebView2 の Utility プロセスだけを対象にした。[GetThreadIOPendingFlag](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-getthreadiopendingflag) の標本をトレースのスレッド ID と時刻で絞った。16 起動でアカウントの Cookie 読み込み中に 76 回観測し、そのうち 72 回で未完了の I/O があった。時刻は近似で、2 ms のスリープを挟んでも実際の観測は各起動 4〜6 回。これは I/O 待ちがあった時間の比率ではない。個別のファイル、デバイス、フィルタードライバーまでは特定できない。この 16 回では文書要求まで 12〜42 ms であり、長い事例の I/O を直接観測したわけではない。

[再追試](lite-cookie-io-slow.jsonl)は 105 ms を超える試行を 3 件得るまで最大 12 回とし、11 回目で終了した。最後の 3 回で長い待ちが発生した。この 3 回とも Cookie 読み込みが完了して約 1 ms 後に文書要求が届いた。

| 文書要求まで | Cookie 読み込み | 3 回のコミット合計 | コミット中のスレッド CPU | I/O 未完了の標本 |
| ---: | ---: | ---: | ---: | ---: |
| 181 ms | 194 ms | 113 ms | 3.0 ms | 8 / 10 |
| 205 ms | 190 ms | 110 ms | 3.4 ms | 10 / 10 |
| 165 ms | 202 ms | 115 ms | 3.2 ms | 10 / 10 |

文書要求まではナビゲーションが起点で、Cookie 読み込みの開始と一致しない。Cookie ストアの初期化で I/O の完了を待つ時間が長くなったことと整合する。上の I/O 標本は読み込み区間全体の値。同期書き込み、セキュリティ検査、ストレージ装置のどれが遅れを生んだかまでは区別できない。データの永続化や保護設定は変更していない。

## 後続 3 枚の並列作成

[専用の試験プログラム](../tests/lite-controllers/Program.cs)で、UI 用とアカウント用を各 1 枚作成した後、同じアカウント用に追加の 3 枚を作った。各窓が同じブラウザープロセスに属することを確認し、実際の guest.js を登録した。登録後のナビゲーションと描画はこの試験に含めない。

[Microsoft のスレッド要件](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/threading-model)に合わせ、各 UI スレッドで独立したメッセージループと親窓、WebView2 環境を用意した。両条件とも 3 本の STA を準備してから計時した。1 本の条件でも 3 枚の非同期処理は同時に開始する。3 本の条件では各スレッドが 1 枚ずつ担当する。コントローラーや環境を別のスレッドから操作していない。

[15 組の記録](lite-controller-sta.jsonl)。起動順を交互に変更。各行は 3 枚の最後の時刻の中央値で、単位は ms。各区間の所要時間を足した値ではない。

| 開始からの経過 | 1 STA | 3 STA | 3 STA が早かった組 |
| --- | ---: | ---: | ---: |
| 最後の窓作成要求 | 2.50 | 0.85 | 15 / 15 |
| 最後のコントローラー初期化完了 | 74.36 | 51.78 | 15 / 15 |
| 最後のスクリプト登録完了 | 82.75 | 80.90 | 12 / 15 |

[ブラウザー内部の別計測](lite-controller-sta-trace.jsonl)では 2 条件を各 4 回実行した。計 48 件の窓作成と登録のイベントはすべて同一試行の CrBrowserMain 上で記録され、時間の重なりはなかった。3 STA でも登録完了までの中央値の差は 1.85 ms。スレッド準備や窓間の操作の受け渡しはこの差に含まれない。今回の構成では 3 STA 化を製品に採用しない。

## 再現手順

リポジトリのルートで .test-sdk の dotnet を使う。[起動診断](../tests/lite/perf/initialization.mjs)の `--sql` は内部トレースとファイル変更通知、`--sql-io` はさらに [I/O の標本](../apps/lite/VerifySql.cs)を記録する。後者は診断時だけ Utility プロセスのスレッドを調べる。標本数が 0 なら I/O の有無を判断できない。起動性能の比較には必ず診断を無効にした別の試行を使う。

```powershell
node apps/lite/build.mjs
dotnet publish apps/lite/Lite.csproj -c Release
$lite = "apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Lite.exe"
node tests/lite/perf/initialization.mjs $lite --sql --fresh
node tests/lite/perf/initialization.mjs $lite --sql
node tests/lite/perf/initialization.mjs $lite --sql-io --fresh
dotnet publish tests/lite-controllers/Controllers.csproj -c Release
node tests/lite-controllers/run.mjs 15
node tests/lite-controllers/run.mjs 4 --trace
node tests/lite/perf/start.mjs $lite --only=lite,electron --fresh=15 --count=15
```

3 版比較では退避した実行ファイルを `--previous=$previous` に指定して `--only=lite,electron,previous` に変更する。
