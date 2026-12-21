# TimelineDeck Lite 実装計画

**L04 はユーザー判断で合格。[L05 設定復元](#l05既存設定を安全に取り込む) は機能試験に合格し、起動性能を残課題として [L06 更新と電源](#l06不可視時の更新を止める) に進む。** L04 は試験用 A/B で確認済み。実際の X 認証と外部ブラウザーの起動は手動確認待ち。ユーザーは[起動後のメモリと CPU の比較](lite-aot-cpu.md)を踏まえ、起動時間の追加調査をいったん終了した。以下のチェックリストは当初の試験計画で、完了判断は全項目の実機検証を意味しない。Electron との CPU 比較には取得回数が一致した区間を使う。

引き継ぎ時は[開発版の範囲とビルド手順](../apps/lite/README.md)を参照する。Lite は Native AOT 発行、GPU 支援無効、React UI と WebView2 の構成を維持する。未登録時はデモを表示する。登録後は Lite 専用のプロファイルとデッキを再利用する。

[新着更新と CPU 計測の検証](lite-accounting.md)では、GPU 支援を無効のまま更新通信と C# ホストの負荷を削減した。

[GPU 支援の比較](lite-gpu.md)では、React 検出後に描画が進む時刻まで測定し、Lite は GPU 支援を既定で無効とする判断を維持した。

[2 タイル表示の再測定](lite-cpu.md)では、読み込み後のアニメーションを停止して CPU 時間を削減した。

[連続起動の再測定](lite-device.md)では、Direct3D の初期化待ちを回避して起動時間の増加を抑えた。L02 と L03 の実装は Windows App SDK の AppWindow と WebView2 コントローラーを直接使う。以前の XAML 版の記録は[起動と 2 タイル表示の追加比較](lite-startup.md)を参照。

L01〜L03 の [初回比較](lite-results.md)、[改善後の再測定](lite-optimized.md)、[ビルド手順](../apps/lite/README.md) を参照。24 タイル時のメモリと復帰は目標を達成。当初は起動時間と 4 タイル時の復帰が基準を超えたため、L04 以降を保留した。

Windows で複数のタイムラインを常時表示する負荷を下げる。WinUI 3 と C# でウィンドウとタイルを管理し、WebView2 で既存の React 画面と X を表示する。Electron 版の配布とデータは維持する。最初に同じ投稿を並べた両版を比較し、軽量化を確認してから移植を広げる。

## 統合順と依存関係

調査基準は main の `f6ae016`。L01 から L11 まで番号順に統合する。番号は計画内の仮 ID。L01 と L02 は main から独立して開始できる。以降は表の前提が入った main から分岐する。★はマージ前に利用者が操作を確認する。

| PR | 前提 | 変更できる範囲 | 担当する共通仕様 |
|---|---|---|---|
| L01 比較環境 | なし | tests/tile-perf.cjs、tests/timeline-fixture.cjs、tests/lite/perf | 計測のみ |
| L02 ★デッキ起動 | なし | apps/lite のプロジェクト、Shell、Bridge、ビルド | HOST-01、03、05、DEMO-01 |
| L03 ★タイル比較 | L01、L02 | Views、Bridge、tests/lite/perf | HOST-02、TILE-05 |
| L04 ★ログイン | L03 | Profiles、Panels、Bridge | ACCOUNT-01〜03、AUTH-01〜02、HOST-04 |
| L05 ★設定復元 | L04 | Storage、Shell | DATA-01〜07 |
| L06 ★更新と電源 | L04 | Refresh、Visibility、Views | REFRESH-01〜11、POWER-01 |
| L07 ★閲覧と投稿 | L06 | Panels、Guest、Input | POST-01〜04、FILTER-01〜03、HOME-01〜02、TILE-01〜03、06 |
| L08 ★複数窓 | L05、L06 | Windows、Views、Shell | DECK-01〜09、TILE-04、07〜09 |
| L09 ★メディア保存 | L07 | Media、Bridge | MEDIA-01〜03 |
| L10 ★Web タイルと拡張 | L08 | WebTiles、Extensions | EXT-01〜04 |
| L11 ★配布 | L01〜L10 の結果 | Packaging、Help、Update、scripts/lite | HELP-01、UPDATE-01〜04 |

表の短縮名は新設する `apps/lite/` 配下。各 PR は対応する `tests/lite/`、[共通仕様](specs/README.md)、日英の操作説明も変更できる。既存の共通コードに不足があれば、両ホストで再現するテストを先に追加し、変更範囲を明記する。L05 と L06、L07 と L08、L09 と L10 は前提を満たせば別々に進められる。

## 既存コードと設計判断

- [前回のホスト分離](multi-host-plan.md)で [DeckHost](../packages/core/src/deck.ts) と [connectDeck](../packages/core/src/wire-deck.ts)、[connectGuest](../packages/core/src/wire-guest.ts) が揃った。[画面テスト](../tests/wire-ui.mjs)の接続先は模擬ホスト。C# 側に [wire](../packages/core/src/wire.ts) の応答処理が必要になる。
- 調査時に Node 24.15.0 と esbuild の browser 指定で、画面と wire、guest と observe と wire、workspace と settings と auto-refresh と traffic の各組をメモリ上で束ねた。どの依存一覧にも Electron はなかった。WebView2 上の実行は未確認。開発機の `dotnet --info` は x64 ランタイムのみで SDK がない。L02 の前に .NET SDK、Windows SDK、WinUI ビルド環境、WebView2 Runtime を確認し、動いた組み合わせを固定する。
- C# が唯一の書き込み元として `Snapshot { revision, state, open }` を保持する。各窓の信頼済みローカル画面で [applyChange](../packages/core/src/workspace.ts) と [parseSettings](../packages/core/src/settings.ts) を呼ぶ。C# は変更要求を直列化し、最新状態と要求を渡す。応答の版と窓を照合して確定し、全窓へ配信する。窓が閉じたら未確定の応答を破棄する。[Node のファイル操作](../packages/platform/src/storage.ts)は C# へ移す。常駐 Node は追加しない。
- 初案はデッキごとにローカル UI 用 WebView2 を一つ置き、各タイルには別の WebView2 を重ねる。WinUI が配置とフォーカスを担当する。UI 用の追加負荷も比較に含める。L03 で空窓、UI のみ、タイルありを切り分ける。UI の固定費が主因なら WinUI で枠を描く試作を同条件で比較し、全面移植の前に判断する。
- [Microsoft のセキュリティ指針](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security)に従い、送受信時に送信元と現在の文書を照合する。C# がビューに役割、デッキ、タイル、アカウント、遷移世代を結び付ける。ページの自己申告を信用しない。X のスクリプトから送れる通知はすべて外部入力として扱い、設定全体やファイル操作権限を渡さない。

## 共通の検証手順

1. 各 PR の前に同じ端末で main の Electron を測る。既存の Lite 経路は変更前の main の Lite も測る。SHA、OS、CPU、電源モード、DPI、Runtime、入力、起動条件を結果に保存する。新経路の比較元は Electron とする。
2. [tile-perf.cjs](../tests/tile-perf.cjs)の 4 列と 24 列で全列、2 列、0 列を順に入れ替え、各 60 秒を 5 回測る。両版で同じローカル応答、表示サイズ、更新間隔を使う。専用データ領域に属する全プロセスを PID で一度ずつ集計する。[WebView2 のプロセス構成](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model)を考慮し、共有 GPU プロセスを重複計上しない。主指標は Private Bytes 合計と CPU 時間の中央値。ワーキングセットも併記する。
3. 各性能欄は L01 の計測器で操作開始から画面反映までを 50 回測り、時間は p95 で比較する。以下の数値は提案する不合格条件で、実測結果ではない。省電力は同一輝度、同一電源条件の消費電力量で別途確認する。測定できなければ未確認とする。
4. 各 PR で `npm run check`、`npm test`、L02 以降は Lite の Release ビルドと `dotnet test` を実行する。既存の Electron 用 UI テストから入力と期待結果を取り出し、Lite の実窓で再現する。単体、実画面、性能の証跡が揃うまで後続の依存 PR を止める。
5. [仕様更新手順](specs/workflow.md)に従い `npm run specs -- WebView2` を再実行する。調査時は全 69 件が未実装。実機で期待結果を満たした ID だけ対応版を更新する。未対応の機能は capabilities から外し、設定値は維持する。失敗時は該当 PR を切り戻し、Electron 版と元の設定で継続できることを確認する。

## L01　比較条件を固定する

- [ ] 前提と対象は独立、tests の性能計測。既存の `process.cpuUsage()` はメインプロセスのみなので、外部計測を両版で使う。
- [ ] `npm run build` 後に `npm run test:tile-perf -- --external` を実行し、列ごとの取得数、復帰描画、プロセス別の負荷を同じ時系列に出す。
- [ ] 単体で途中終了した PID と重複 PID を含む集計を検証する。
- [ ] 実画面で 24 列から 2 列に絞り、最小化して戻す。非表示列の定常取得はゼロ、表示列はすべて再開する。
- [ ] 性能は main の外部計測ありとなしで復帰時間を比較し、計測による悪化が 5% を超えたら失敗。

## L02　WinUI からデッキを開く

- [ ] 前提と対象は独立、Shell と Bridge。Lite 専用ビルドで UI 資産を出力し、Electron の dist を上書きしない。
- [ ] ローカル専用の画面で `connectDeck` を React 起動前に接続する。C# が hello、boot、change、sync、通知、終了を処理し、デモの状態をメモリに保つ。
- [ ] 単体で [wire テスト](../tests/wire.test.mjs)と同じ JSON を使い、版の逆転、重複、タイムアウト、別窓の偽装、破棄後の応答を検証する。
- [ ] 実画面でデモ投稿を追加し、設定を開閉する。外部文書や子フレームから設定変更できず、再起動後にデモ投稿が残らない。
- [ ] 性能はプロセス開始から操作可能までが main 比 110% 超で失敗。初回と再起動を分ける。

## L03　実タイルで軽量化の見込みを判定する

- [ ] L01、L02 後に Views と Bridge で `Layout` を照合し、ローカル試験ページに `connectGuest` と [startGuest](../packages/guest/src/guest.ts) を接続する。試験応答の差し替えはテスト起動に限定する。
- [ ] 比較用に表示列だけを Electron と同じ周期で更新する。L06 で実際の制限と遮蔽判定に切り替える。単体で削除済みタイル、別アカウント、古い遷移の通知を破棄する。DPI とズームを二重に掛けない。
- [ ] 実画面で [拡大テスト](../tests/scaling.mjs)と同じ選択変更を行う。描画後に各列の境界が 1 物理ピクセル以内で一致し、設定画面が隠れない。別窓へ移す試験で入力とスクロールを保持できるかも記録する。
- [ ] 性能は 24 列中 2 列表示でメモリ削減が 15% 未満、全列表示で CPU 増加が 5% 超、または復帰時間が 10% 超悪化したら移植拡大を止める。取得数や描画内容が異なる結果は無効とする。

## L04　アカウントごとにログインを分ける

- [x] L03 後に Profiles、Panels、Bridge を追加する。Lite 専用データ領域で [WebView2 の複数プロファイル](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/multi-profile-support)を試し、同じアカウントだけで共有する。
- [x] 単体で登録中の表示制限、削除後の再利用禁止、ブラウザーの選択順を確認する。
- [x] [実画面試験](../tests/lite/accounts.mjs)で A と B を登録し、再起動後に両方のセッションを確認した。A の削除後も B が使える。
- [ ] 実際の X の認証は[手動確認](specs/manual.md)に従う。複数窓の確認は L08 で完了する。
- [x] [同じローカル認証済みページ](../tests/lite/perf/account.html)を 1 タイルで 50 回ずつ再読み込みした。ナビゲーション開始から最初のコンテンツ描画までの p95 は [Electron](../tests/lite/perf/accounts.mjs) 40 ms、[Lite Native AOT](../apps/lite/VerifyAccounts.cs) 32 ms。上限 44 ms（main 比 110%）以内。各回で B の Cookie と表示状態を確認した。実際の X の応答時間やプロセス起動時間は含まない。

## L05　既存設定を安全に取り込む

- [x] [設定の復元](../apps/lite/README.md#設定を復元する)で明示選択した JSON のコピーを読み込む。保存先を Lite 用に分離し、元のパスや Cookie を引き継がない。保存は一時ファイルから置換する。DATA-07 の旧版自動探索と旧保存先の継承はこの方針と異なるため対象外。
- [x] [旧形式の移行](../tests/lite-settings.test.mjs)と[破損、復元候補の差し替え、書き込み失敗](../tests/lite/StorageTests.cs)を検証した。
- [x] [実画面](../tests/lite/storage.mjs)で復元し、再起動後の列順と検索を確認した。両版の同時起動中と終了後に Electron 版の元ファイルの SHA-256 が一致した。
- [ ] 性能は同一設定の読込開始から初回表示までが main 比 110% 超で失敗。[スクリプトの読み込み順を変更した後の通常起動](lite-storage-start.md)の p95 は Lite Native AOT 662.4 ms、Electron 544.3 ms。上限 598.7 ms を 63.7 ms 超過。起動性能の改善と再測定は残課題とし、L06 の開始条件には含めない。

初回の連続測定は Electron 629.3 ms、Lite 810.3 ms。共通コードの重複を除いて UI を一つの JavaScript にまとめた後、先に起動する版を交互にして各 50 回測定した時点では Electron 627.8 ms、Lite 753.5 ms。両版とも 1280 × 680、GPU 支援なし、各 1 回の予熱後は保存先を再利用。設定の読み込み開始から、先頭列の「復元したホーム」を表示状態で検出した次の描画フレームまでを計測した。起動順と実装を同時に変更したため、差をバンドル変更だけの効果とは判断できない。

## L06　不可視時の更新を止める

- [ ] L04 後に Refresh、Visibility、Views で C# が電源、遮蔽、更新時刻を管理する。信頼済み UI で共通の traffic と auto-refresh を評価し、アカウントと操作ごとの残量は全窓で共有する。
- [ ] 通信応答を優先し、取得できない項目だけ [observe](../packages/guest/src/observe.ts) の pageRates を使う。重複計上を防ぐ。非表示時は更新を止めてから休止を試し、復帰時は可視性を再判定する。
- [ ] 単体で 429、解除時刻のみ、手動枠、タイマー停止中の部分露出、初回既読と未読増加を検証する。
- [ ] 実画面で [電源通知](../tests/views.mjs)と [通知テスト](../tests/topics.mjs)を再現する。画面オフでは取得ゼロ、オンで見える列だけ再開し、初回既読は 1 回。実際の X で取得できたヘッダー名だけ記録する。
- [ ] 性能は 24 列中 2 列表示で CPU 時間の削減が 10% 未満、または復帰時間が main 比 110% 超で失敗。

## L07　閲覧、検索、投稿操作をつなぐ

- [ ] L06 後に Panels、Guest、Input から既存のフィルター、ホーム、検索、投稿画面を呼ぶ。地域取得やプロフィール表示に必要な別ページも対象にする。
- [ ] 単体で設定の優先順位、引用と返信の判定、IME 変換中のキー処理を照合する。実窓で固定高を含む列の均等割り、列間移動、リスト名の補完を確認する。
- [ ] 実画面で同じ投稿を 2 列に並べ、片方だけ絞り込む。試験ページで別アカウントを選び、投稿要求がそのアカウントで 1 回だけ発生する。外部へ投稿しない。
- [ ] 性能は同じ投稿群の受信から絞り込み後の描画までが main 比 110% 超で失敗。

## L08　複数窓でタイルを移動する

- [ ] L05、L06 後に Windows、Views、Shell でデッキの復元、スナップ、トレイ、窓間移動を実装する。L03 の結果に基づき移動中も同じページを保持する。
- [ ] 単体で競合するサイズ変更、最後の列の移動、画面構成変更後の座標補正を検証する。
- [ ] 実画面で [複数窓テスト](../tests/multiwindow.mjs)を再現する。異なる DPI の窓間で移動と取消を行い、再読込ゼロ、入力と位置の保持、同一アカウントの共有を確認する。
- [ ] 性能はドロップから移動先の描画までが main 比 110% 超で失敗。

## L09　画像と動画を保存する

- [ ] L07 後に Media と Bridge で [wire-media](../packages/core/src/wire-media.ts) の URL と分割転送を受ける。保存先はホストが決める。
- [ ] 単体で送信元、サイズ、順序を検証し、取消や遷移で一時ファイルを消す。
- [ ] 実画面で動画を拡大して保存を取り消し、再操作で元解像度の PNG を開く。閉じると元の投稿に戻る。
- [ ] 性能は 32 MiB の転送でダイアログ待ちを除き、main の JSON 経路比 120% 超で失敗。

## L10　Web タイルと拡張の対応範囲を確定する

- [ ] L08 後に WebTiles と Extensions で通常の Web ページを X 用ブリッジから分離する。拡張の対応可否は [既存の試験手順](store-extensions.md)で個別に判定する。
- [ ] 単体でプロファイル別の有効状態と削除取消を検証する。
- [ ] 実画面で 2 色の Web タイルを開き、対象だけにポップアップと撮影結果が対応するか確認する。非互換なら該当機能を非公開にし、未対応 ID を残す。機能差を許容するかは配布前に判断する。
- [ ] 性能は拡張なしの Web タイル初回描画が main 比 110% 超で失敗。

## L11　Windows 配布候補を検証する

- [ ] L01〜L10 の結果を揃え、Packaging、Help、Update に Lite 固有の製品 ID、更新元、ヘルプを設定する。Electron の更新を取り込まない。
- [ ] 単体で別製品、異なる CPU、破損した更新を拒否する。
- [ ] 実画面で x64 と ARM64 のクリーン環境に導入し、Runtime 不足時の案内、両版の共存、更新取消、試験更新、Lite だけの削除を確認する。実配布は別途承認後に行う。
- [ ] 性能は両配布版で L02、L03、L06 の条件を再確認する。配布物が Electron 版以上なら失敗。追加ランタイムの取得量と導入後容量も別記する。未確認仕様、機能差、消費電力量を添えて公開可否を判断する。
