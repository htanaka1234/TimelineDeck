# Electron 版と Air 版の CPU・メモリ比較（通常・共有SPA）

**日本語** · [English](#english)

Electron 版と Air 版を、タイルごとに X のページを開く「通常」と、同じアカウントのタイルを 1 つのページにまとめる「共有SPA」で比べました。2027-01-01 に Windows の実機で測った、[PR 34](https://github.com/htanaka1234/TimelineDeck/pull/34) の軽量化を含む版の結果です。

共有SPA は「設定」→「全般」→「タイムラインの画面を共有する（試験機能）」で有効にします。初期値はオフです。

## 待機中（2 デッキ・14 タイル）

| 指標 | Electron 通常 | Electron 共有SPA | Air 通常 | Air 共有SPA |
| --- | ---: | ---: | ---: | ---: |
| メモリ（MiB） | 1,154（1,141〜1,156） | 657（652〜661） | 1,196（1,186〜1,202） | 617（607〜625） |
| CPU サイクル（10 億/秒） | 0.230（0.220〜0.233） | 0.075（0.073〜0.076） | 0.227（0.225〜0.228） | 0.080（0.079〜0.080） |
| CPU 使用率（1 論理コア = 100%） | 2.03%（1.33〜3.25） | 1.38%（1.22〜1.48） | 1.87%（1.59〜2.58） | 0.83%（0.81〜0.86） |
| 測定中のタイムライン取得回数 | 4 | 0 | 4 | 0 |

60 秒間を 3 回測った中央値です。かっこ内は 3 回の範囲です。

- 共有SPA のメモリは、通常より Electron 版で 43%、Air 版で 48% 少なくなりました。
- 共有SPA の CPU サイクルは、通常より Electron 版で 67%、Air 版で 65% 少なくなりました。通常では測定中に 4 回の取得があったため、差にはその処理も含まれます。
- 同じモードで比べると、Electron 版と Air 版の差は小さく、メモリの差は通常で 42 MiB、共有SPA で 40 MiB でした。

## 10 秒ごとの自動更新（1 デッキ・4 タイル、共有SPA）

| 指標 | Electron 共有SPA | Air 共有SPA |
| --- | ---: | ---: |
| メモリ（MiB） | 441 | 464 |
| メモリの最大（MiB） | 493 | 482 |
| CPU サイクル（10 億/秒） | 0.258 | 0.218 |
| CPU 使用率（1 論理コア = 100%） | 4.8% | 3.5% |
| 10 分間のタイムライン取得回数 | 210 | 216 |

10 分間を各 1 回測りました。最大と取得回数を除き、約 1 分ごとの値の中央値です。通常ではこの条件を測っていません。

## PR 34 による変化

CPU サイクル（10 億/秒）の変更前後です。

| 条件 | Electron 前 → 後 | Air 前 → 後 |
| --- | ---: | ---: |
| 通常・待機中 | 0.280 → 0.230（−18%） | 0.248 → 0.227（−9%） |
| 共有SPA・待機中 | 0.160 → 0.075（−53%） | 0.158 → 0.080（−49%） |
| 共有SPA・10 秒ごとに更新 | 0.328 → 0.258（−21%） | 0.285 → 0.218（−23%） |

待機中のメモリは、通常では Electron 版が 1,172 から 1,154 MiB になり、Air 版は 1,196 MiB のままでした。共有SPA では Electron 版が 628 から 657 MiB、Air 版が 595 から 617 MiB に増えました。増えた原因は分かっていません。

## 測定条件と注意

- Ryzen 7 8845HS、Windows 11（26300.10253）、WebView2 159.0.4402.78、1920×1200、表示倍率 100%。リモートデスクトップ接続のため、画面の更新は約 32 fps です。
- 変更前はコミット 33fdc6b、変更後は 5856fcb。Electron 版は開発用の Electron 45.8.2、Air 版は Native AOT の発行版です。ハードウェア アクセラレーションはオフです。
- [保存した X の公式 SPA と PC 内の模擬サーバー](spa-benchmark.md)を使いました。実際の X、動画、広告は含みません。待機中の測定では、自動更新の間隔を 600 秒にしました。
- メモリは全プロセスの専有メモリ（Private Bytes）、CPU は全プロセスの合計です。CPU 使用率は 15.6 ms 刻みで記録され、短い処理を取りこぼします。CPU の比較にはサイクル数を使ってください。
- ほかのアプリが動いている状態で測りました。60 Hz 以上の画面と、10 分を超える使用では測っていません。

以前の版の測定は[公式 SPA での測定結果（2026-12-24）](spa-benchmark-results.md)にあります。構成や更新間隔が異なるため、この表とは直接比べられません。

## English

CPU and memory use of the Electron and Air editions, measured on a Windows PC on 2027-01-01 with the changes in [PR 34](https://github.com/htanaka1234/TimelineDeck/pull/34). **Standard** opens one X page per tile. **Shared** puts an account's tiles in one X page; it is experimental and off by default.

Idle, two decks with 14 tiles, median of three 60-second runs:

| Metric | Electron standard | Electron shared | Air standard | Air shared |
| --- | ---: | ---: | ---: | ---: |
| Memory (MiB) | 1,154 | 657 | 1,196 | 617 |
| CPU cycles (billion/s) | 0.230 | 0.075 | 0.227 | 0.080 |
| CPU use (100% = one logical core) | 2.03% | 1.38% | 1.87% | 0.83% |
| Timeline requests during the run | 4 | 0 | 4 | 0 |

Refreshing every 10 seconds, one deck with 4 tiles, shared mode, one 10-minute run each:

| Metric | Electron shared | Air shared |
| --- | ---: | ---: |
| Memory (MiB) | 441 | 464 |
| CPU cycles (billion/s) | 0.258 | 0.218 |
| CPU use (100% = one logical core) | 4.8% | 3.5% |

Measured on a Ryzen 7 8845HS over Remote Desktop (about 32 fps), with a saved copy of X's official web client and a local mock server. Memory is Private Bytes across all processes. CPU use misses short bursts on Windows, so compare cycles instead. Displays at 60 Hz or above and runs longer than 10 minutes were not measured.
