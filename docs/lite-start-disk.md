# Lite 起動時の同期書き込みと後続列の作成

[前回の調査](lite-start-parallel.md)で、アカウント用 Cookie ストアを開くスレッドに未完了の I/O があった。今回は同じ時間帯のドライブとセキュリティソフトの活動を比較した。Windows x64、C ドライブは NVMe SSD。試験には専用の一時フォルダーとローカルページを使った。保護設定、除外リスト、実アカウントは変更していない。

## Cookie の読み込みが長い回に何が違うか

[25 回の計測](lite-cookie-disk.jsonl)。初回は別の時間帯に 8 回と 5 回、再起動は 12 回。遅い回の発生率を推定する試験ではない。時間は中央値、単位は ms。未完了は Cookie 読み込み中の対象スレッドの標本数で、経過時間の割合は表さない。

| 条件 | Cookie 読み込み | Navigate から文書要求 | 読み込み完了から文書要求 | I/O 未完了 | ドライブ書き込み回数 | 書き込み累積時間 | 検査プロセス CPU |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 初回 8 回 | 102.3 | 32.2 | 0.53 | 34 / 38 | 352.5 | 219.9 | 54.7 |
| 初回 5 回 | 240.8 | 167.3 | 0.63 | 63 / 63 | 449 | 590.2 | 78.1 |
| 再起動 12 回 | 2.8 | 9.2 | 87.5 | 標本なし | 32 | 15.3 | 23.4 |

[計測器](../tests/lite/perf/disk.ps1)は起動時計を UTC に合わせ、読み込み区間の外側に最も近い 2 標本の差を取る。実際の計測幅は各群で 122、268、24.5 ms。特に再起動は短く、同時に走る別の仕事を含む。PhysicalDisk はドライブ全体の値で、並行する書き込みの累積時間は経過時間を超えうる。初回 5 回の群では、コントローラー要求後 20〜170 ms と Cookie 読み込み終了後 30〜180 ms の累積書き込みはそれぞれ 7.7、5.0 ms。書き込みは読み込み区間に集中した。

[Get-MpComputerStatus](https://learn.microsoft.com/powershell/module/defender/get-mpcomputerstatus) で Defender は停止状態。Windows に登録された Bitdefender の bdservicehost 全インスタンスを合算した。初回 13 回中 11 回は読み込み区間に検査プロセスの読み書き増分が 0。CPU 時間を計測幅で割った中央値は 0.44 から 0.35 に下がった。検査プロセスの活動が遅れの主因という証拠は弱い。プロセスの CPU 時間だけではカーネル内の検査時間は分からない。

## 独立した同期保存試験

[一時ファイルでの対照試験](lite-flush-control.jsonl)では、4 KiB を同じ場所に上書きし、毎回 [FileStream.Flush](https://learn.microsoft.com/en-us/dotnet/api/system.io.filestream.flush) に false または true を渡した。試行ごとに順序を反転。40 回の上書きは 10 組の中央値で 0.51 → 71.79 ms。同期ありでも全 10 回で検査プロセスの CPU と読み取り増分は 0 だった。

NTFS の File flush カウンターは、この短い区間では 40 回同期しても 0 件を返した。Cookie 単位の時間には使わない。1,200 回に延ばすと以下の値になった。時間は ms。

| 試行 | 同期なし | 同期あり | NTFS 件数 | NTFS 累積 | 検査プロセス CPU（同期あり） |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 12.0 | 4218.7 | 1208 | 4240.9 | 0 |
| 2 | 11.4 | 2540.5 | 1201 | 2514.5 | 0 |
| 3 | 12.5 | 2248.3 | 1203 | 2230.0 | 0 |
| 4 | 11.5 | 2276.8 | 1218 | 2301.6 | 156.3 |

同期保存だけで遅れが再現し、NTFS の累積時間と経過時間の差は全回で約 1.1% 以内。現状では NTFS 以降の同期 I/O が有力。ただし別ファイルでの再現で、ドライブ全体の値には他の書き込みも含む。SSD 本体とドライバーの内訳は不明。Windows Performance Recorder の DiskIO と Minifilter はプロファイル権限不足（0xc5585011）で開始できなかった。Cookie ファイル単位でフィルター通過時間とデバイス待ちを分けるには、この記録が必要になる。

## WebView2 の直列処理

[スクリプトの比較](lite-controller-size.jsonl)は 1 STA、各 5 回、順序を循環。先頭列は常に実スクリプト、後続 3 枚だけを切り替えた。登録 1 件の列は CrBrowserMain 上の 15 件の中央値。ほかは一括開始から 3 枚目までの中央値、単位は ms。

| 登録した内容 | 登録 1 件 | 全窓作成 | 全登録完了 |
| --- | ---: | ---: | ---: |
| 通常の guest.js | 6.07 | 81.47 | 90.68 |
| 同じ文字数のコメント | 2.65 | 74.13 | 78.89 |
| void 0; | 0.05 | 61.95 | 63.37 |

文字数と内容の両方で差が出た。窓作成と登録は交互に進むため、全登録完了の差すべてを登録処理の短縮とはみなせない。[WebView2 のスレッド制約](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/threading-model)と[登録完了を待つ条件](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.addscripttoexecuteondocumentcreatedasync)を維持した。

[実画面 8 組](lite-start-lazy.jsonl)では、全文を関数で囲みトップフレームでのみ呼ぶ試作を比較した。初回 T2 は変更前 945 → 946 ms、4 枚は 1064 → 1040 ms。再起動 T2 が 631 → 644 ms、4 枚が 813 → 825 ms になり、採用しなかった。

## 後続列が待つ上限の変更

[各 15 組の実画面試験](lite-start-overlap.jsonl)。先頭の接続から 16 ms 待つ条件は共通で、後続列が待つ上限を 250 ms から 64 ms に短縮した。診断を無効にし、同じローカル 4 列を 1280 × 680 で開き、起動順を循環させた。Lite は Native AOT Release。初回は毎回新しい保存先で、再起動では各版の最後の保存先を使った。中央値 / p95（15 回の最大）、単位は ms。

| 条件 | 版 | T1 | T2 | 4 枚 |
| --- | --- | ---: | ---: | ---: |
| 初回 | 現行 | 126 / 138 | 743 / 792 | 869 / 926 |
| 初回 | 64 ms | 133 / 341 | 752 / 1154 | 873 / 1185 |
| 初回 | Electron | 573 / 636 | 691 / 774 | 723 / 806 |
| 再起動 | 現行 | 122 / 143 | 623 / 663 | 811 / 855 |
| 再起動 | 64 ms | 125 / 131 | 622 / 692 | 799 / 847 |
| 再起動 | Electron | 528 / 566 | 635 / 666 | 651 / 681 |

T2 は両アプリとも最初に表示された 1 枚。現行の Lite は全 30 回で先頭列だった。64 ms 版は初回 2 回で先頭列の接続通知より前に後続の作成を開始した。うち 1 回は後続列が先頭列より約 31 ms 早く表示された。現行の初回 15 回では同程度に長い待ちがなく、遅いケースでの効果は比較できない。初回の改善を確認できず、上限は 250 ms を維持した。現行は T1 が全 30 組、T2 が初回 1 組と再起動 9 組で Electron より短く、4 枚は全組で長かった。

## 再現手順

リポジトリ直下で .test-sdk の dotnet を使う。Scanner は対象の Windows パフォーマンスカウンターのプロセス名。診断と画面比較は同時に実行しない。

```powershell
node apps/lite/build.mjs
dotnet publish apps/lite/Lite.csproj -c Release
$lite = "apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Lite.exe"
$probe = "tests/lite/perf/disk.ps1"
pwsh -NoProfile -File $probe -Lite $lite -Scanner bdservicehost -Count 8
pwsh -NoProfile -File $probe -Lite $lite -Scanner bdservicehost -Count 12 -Reuse
pwsh -NoProfile -File $probe -Lite $lite -Scanner bdservicehost -Count 10 -Control
pwsh -NoProfile -File $probe -Lite $lite -Scanner bdservicehost -Count 4 -Control -Writes 1200
dotnet publish tests/lite-controllers/Controllers.csproj -c Release
node tests/lite-controllers/run.mjs 5 --sizes --trace
node tests/lite/perf/start.mjs $lite --only=lite,electron --fresh=15 --count=15
```

試作の 3 版比較は変更前の publish 一式を別に退避し、末尾のコマンドに `--previous=$previous` を加え、`--only=lite,electron,previous` に変更した。
