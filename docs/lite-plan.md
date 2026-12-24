# TimelineDeck Lite 実装計画

**L01〜L11 は合格。T1・T2 はユーザー判定で合格。[L11 の x64 ZIP](lite-l11-release.md) はローカル検証を実施し、公開は保留。** [L05 設定復元](#l05既存設定を安全に取り込む) は機能試験に合格し、起動性能は新基準で合格とした。 L04 は試験用 A/B で確認済み。外部ブラウザーは[実機で確認済み](lite-device-checks.md)。実際の X 認証は手動確認待ち。ユーザーは[起動後のメモリと CPU の比較](lite-aot-cpu.md)を踏まえ、起動時間の追加調査をいったん終了した。以下のチェックリストは当初の試験計画で、完了判断は全項目の実機検証を意味しない。Electron との CPU 比較には取得回数が一致した区間を使う。

引き継ぎ時は[開発版の範囲とビルド手順](../apps/lite/README.md)を参照する。Lite は Native AOT 発行、GPU 支援無効、React UI と WebView2 の構成を維持する。未登録時はデモを表示する。登録後は Lite 専用のプロファイルとデッキを再利用する。

[新着更新と CPU 計測の検証](lite-accounting.md)では、GPU 支援を無効のまま更新通信と C# ホストの負荷を削減した。

[GPU 支援の比較](lite-gpu.md)では、React 検出後に描画が進む時刻まで測定し、Lite は GPU 支援を既定で無効とする判断を維持した。

[2 タイル表示の再測定](lite-cpu.md)では、読み込み後のアニメーションを停止して CPU 時間を削減した。

[連続起動の再測定](lite-device.md)では、Direct3D の初期化待ちを回避して起動時間の増加を抑えた。L02 と L03 の実装は Windows App SDK の AppWindow と WebView2 コントローラーを直接使う。以前の XAML 版の記録は[起動と 2 タイル表示の追加比較](lite-startup.md)を参照。

L01〜L03 の [初回比較](lite-results.md)、[改善後の再測定](lite-optimized.md)、[ビルド手順](../apps/lite/README.md) を参照。24 タイル時のメモリと復帰は目標を達成。当初は起動時間と 4 タイル時の復帰が基準を超えたため、L04 以降を保留した。

Windows で複数のタイムラインを常時表示する負荷を下げる。WinUI 3 と C# でウィンドウとタイルを管理し、WebView2 で既存の React 画面と X を表示する。Electron 版の配布とデータは維持する。最初に同じ投稿を並べた両版を比較し、軽量化を確認してから移植を広げる。

## 残課題

**全段階合格、公開は保留。** [共通仕様](specs/README.md) 69 件のうち、WebView2 は 54 件が現行版に対応、5 件が未実装、10 件が確認待ち。L11 合格時点の残り 27 件から、下表の 15 件に減った。「未実装」は仕様一覧の表記で、部分実装や Lite の対象外も含む。実機試験や性能測定の件数は別に管理する。

| 段階 | 未実装 | 確認待ち | 残る作業と完了条件 |
| --- | --- | --- | --- |
| L01 比較環境 | — | — | [外部計測の有無](lite-device-checks.md)を各 50 回比較。復帰描画 p95 は 32 → 31 ms で悪化 5% 以内。 |
| L02 起動 | — | — | 高 DPI で固定 UI から React への引き継ぎを確認する。 |
| L03 タイル | — | — | 古い配置の拒否と表示倍率 100%・125% の幅差 1 物理ピクセル以内を確認済み。 |
| L04 ログイン | — | AUTH-02 | [ACCOUNT-03](lite-device-checks.md) は既定の Chrome と全体指定の Edge で確認済み。専用アカウントで実際の X 認証後に再起動し、セッションの維持と分離を確認する。 |
| L05 設定復元 | DATA-07 | — | **対象外**。明示選択した JSON のコピーのみ取り込み、旧保存先や Cookie を継承しない。配布時にこの差を明記する。旧起動基準の超過は現行の [T1・T2 合格](lite-start-caption.md)で終了。 |
| L06 更新・電源 | — | POWER-01 | 実機でロックとスリープを別々に試し、復帰後に読み返し中の列が停止を維持することを確認する。[列数切り替えの定常負荷](lite-refresh-split.md)は 5 周確認。切り替え直後の取得数の差、実際の X のヘッダー名と端末の消費電力量が残る。 |
| L07 閲覧・投稿 | — | POST-02、POST-03 | OS メニューの 4 操作は確認済み。実クリップボード、ウェブ検索の外部起動、実際の X カードの表示と本人確認の挙動を照合する。外部投稿やフォロー・解除は行わない。 |
| L08 複数窓 | — | DECK-08、TILE-07、TILE-09 | [DECK-09](lite-device-checks.md) は 100% の単画面で確認済み。異なる DPI の複数画面で作業領域への補正、タイルの移動・切り離し・取消を確認する。 |
| L09 保存 | — | — | [追加 2 件を確認](lite-device-checks.md)。Native AOT 版で保存形式の指定時に起きた例外を修正。 |
| L10 拡張 | EXT-01、EXT-02、EXT-03、EXT-04 | — | **提供**。当初は非提供とし、後に EXT-01〜04 へ対応した。[試験結果と制約](store-extensions.md#lite-の対応範囲)を参照。 |
| L11 配布 | — | HELP-01、UPDATE-03、UPDATE-04 | [配布候補の検証](lite-l11-release.md)で保留した 2 件を下記の単位で管理する。 |

### L02・L03・L06 の仕様照合

Windows x64 の Native AOT 版と一時プロファイルを使用。対象 11 件中 10 件を確認し、POWER-01 はユーザー判断で実機確認待ちのまま合格。仕様の入力と期待結果は変更していない。

| 対象 | 確認内容 |
| --- | --- |
| HOST-01・03 | [JSON 接続](../tests/wire.test.mjs)で購読開始前の最新通知、逆順、重複、解除後の破棄、許可オリジンとフレーム条件を確認。[実窓](../apps/lite/Verify.cs)ではゲストと子フレームから操作を試み、設定が変わらずホスト環境も見えないことを確認した。 |
| DEMO-01 | [設定試験](../tests/lite/storage.mjs)でデモ投稿とブックマークが表示され、書き出した JSON が元の設定と一致し、次のプロセスで投稿が残らないことを確認。 |
| HOST-02 | [古い配置](../apps/lite/Verify.cs)で削除した列と別アカウントの指定を除外。[複数窓](../apps/lite/VerifyWindows.cs)で削除したデッキの再オープンを拒否した。 |
| REFRESH-03・10・11 | [2 窓の実画面](../apps/lite/VerifyWindows.cs)で上限 5、残り 4、取り置き 50% の最後の 1 回を共有。取り置き 100% でも手動更新できた。60 秒と 120 秒の列でそれぞれ 90 秒と 180 秒の表示を確認。[時刻を指定した試験](../tests/lite-refresh.test.mjs)で 90 秒と 180 秒の取得指示、別枠の独立、残数の逆戻り防止、解除後の要求分散を確認。通信開始後は操作予約の 4 秒を過ぎても終了まで枠を保持するよう修正した。 |
| REFRESH-04・POWER-01 | [停止理由の重複](../tests/lite-refresh.test.mjs)で無操作だけ解除しても読み返しを続け、残り 5 秒または 3 秒を維持。[模擬復帰](../apps/lite/Verify.cs)で画面オフ中の取得は 0 回。復帰後に先頭の列だけが更新され、読み返し中の列は先頭に戻すまで停止した。 |
| REFRESH-06 | [デッキを閉じて再表示](../apps/lite/VerifyWindows.cs)すると、30 秒設定で 10 秒後に残り約 20 秒となり、同じページの入力とスクロール位置を保持。期限切れ、更新オフ、通知列は新しく読み込むように修正。トレイ一括収納では投稿下書きを維持した。 |
| REFRESH-07 | [履歴の実窓試験](../apps/lite/VerifyTimeline.cs)で最初の旧先頭へ 160 px 移動。短い更新では既存履歴を変えず、画面の高さを超える更新を繰り返すと最新の 3 件だけを保持した。 |

通知の未読増加とリスト復旧でタイムアウトが発生したため、試験ページでは実際のマウスの進入を除外し、進入・退出を明示的に発生させた。未読増加の保留と退出後の再取得を確認した。過去のタイムアウトとの因果関係は未確定。

### 次に確認する順序

1. **電源の実機確認（合格済み、追試は保留）**　[POWER-01](specs/manual.md#power-01) は模擬イベントまで確認した。実機ロックとスリープでは、各列の取得時刻と復帰前後の読み返し位置を記録する。
2. **実機と計測**　L02・L08 は同じ複数画面環境で確認する。L06・L11 共通の[表示列数切り替え](lite-refresh-split.md)は初動と定常時を分けて記録した。消費電力量は同じ輝度・電源条件で測る。L04・L06・L07 の外部連携は専用環境で [手動手順](specs/manual.md)に沿って確認する。
3. **L11 の実機確認（保留 1）**　クリーンな x64・ARM64 で Runtime 不足時の案内、追加取得量、導入から削除までを確認する。ARM64 は Native AOT 発行、実機更新と性能比較も必要。HELP-01 は環境情報のコピー、ライセンスと設定フォルダーの起動まで確認する。
4. **L11 の更新経路（保留 2）**　承認された配布先で WinGet の取消・承認と、HTTPS の最新版・通信失敗・準備完了・再起動を確認する。通常 ZIP は両方無効のまま。署名・公開・実配布は別途判断する。

[仕様更新手順](specs/workflow.md)に従い、期待結果をすべて確認した ID だけ対応版を更新し、`npm run specs -- WebView2` で再集計する。以下は当初の計画と各段階の記録。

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
- [x] [外部計測の影響](lite-device-checks.md)は Electron 24 列で復帰描画 p95 が計測なし 32 ms、あり 31 ms。悪化 5% 以内。

## L02　WinUI からデッキを開く

- [x] 前提と対象は独立、Shell と Bridge。Lite 専用ビルドで UI 資産を出力し、Electron の dist を上書きしない。
- [x] ローカル専用の画面で `connectDeck` を React 起動前に接続する。C# が hello、boot、change、sync、通知、終了を処理し、デモの状態をメモリに保つ。
- [x] 単体で [wire テスト](../tests/wire.test.mjs)と同じ JSON を使い、版の逆転、重複、タイムアウト、別窓の偽装、破棄後の応答を検証する。
- [x] 実画面でデモ投稿を追加し、設定を開閉する。外部文書や子フレームから設定変更できず、再起動後にデモ投稿が残らない。
- [x] 起動はプロセス開始から、完成した固定 UI が入力を受け付けるまでを T1、見えている 4 枚すべてが表示されるまでを T2 とする。初回・再起動の中央値と p95 をそれぞれ比較し、T1 は Electron 未満、T2 は同条件の Electron の 4 枚表示 + 200 ms 以内を目標とする。T1 の中央値 200 ms 以内は努力目標。React 準備完了と先頭タイルの表示は参考指標。従来の記録で T2 と呼んでいた先頭タイルはログの tile、新しい T2 は last に対応する。[タイトルバー統合と 4 枚優先の検証](lite-start-caption.md)を参照。

旧基準の T1 はユーザー判定で合格。画像の保存と再表示は廃止済み。[新基準の実窓比較](lite-start-view.md#操作バーのスタイルを揃えた後の比較)では T1 が初回 131 / 148 ms、再起動 127 / 137 ms（中央値 / p95）。表示倍率 100% で確認し、高 DPI の実窓は未確認。

以下は廃止前の[起動最適化ブランチで各 15 回測定した中央値](lite-start-view.md)（ms）。保存先を再利用した条件で T1 の必須基準を満たした。

| 指標 | Lite 先行表示あり | Lite 先行表示なし | Electron |
| --- | ---: | ---: | ---: |
| T1 | 70 | 580 | 481 |
| 先頭タイル（旧 T2） | 582 | 718 | 557 |
| 4 枚すべて（現 T2） | 677 | 718 | 588 |
| React 準備完了 | 711 | 580 | 481 |

## L03　実タイルで軽量化の見込みを判定する

- [x] L01、L02 後に Views と Bridge で `Layout` を照合し、ローカル試験ページに `connectGuest` と [startGuest](../packages/guest/src/guest.ts) を接続する。試験応答の差し替えはテスト起動に限定する。
- [ ] 比較用に表示列だけを Electron と同じ周期で更新する。L06 で実際の制限と遮蔽判定に切り替える。単体で削除済みタイル、別アカウント、古い遷移の通知を破棄する。DPI とズームを二重に掛けない。
- [x] 実画面で [拡大テスト](../tests/scaling.mjs)と同じ選択変更を行う。描画後に各列の境界が 1 物理ピクセル以内で一致し、設定画面が隠れない。別窓へ移す試験で入力とスクロールを保持できるかも記録する。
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
- [x] [設定復元の旧計測](lite-storage-start.md)では p95 が従来の上限を超えた。[現行の T1・T2 基準](lite-start-caption.md)で起動はユーザー判定により合格。旧条件での再測定は行っていない。

初回の連続測定は Electron 629.3 ms、Lite 810.3 ms。共通コードの重複を除いて UI を一つの JavaScript にまとめた後、先に起動する版を交互にして各 50 回測定した時点では Electron 627.8 ms、Lite 753.5 ms。両版とも 1280 × 680、GPU 支援なし、各 1 回の予熱後は保存先を再利用。設定の読み込み開始から、先頭列の「復元したホーム」を表示状態で検出した次の描画フレームまでを計測した。起動順と実装を同時に変更したため、差をバンドル変更だけの効果とは判断できない。

## L06　不可視時の更新を止める

- [x] [画面電源の通知](../apps/lite/DisplayPower.cs)とウィンドウの表示状態を組み合わせて更新を制御する。[実画面試験](../apps/lite/Verify.cs)で電源通知を模擬し、休止後 6 秒間の取得が 0 件、最小化中は再開せず、復帰後は 4 列中見えている 2 列だけが取得することを確認した。ロック・スリープ・画面オフが重なる場合を模擬通知で確認した。実機のロック・スリープは手動確認待ち。
- [x] [可視性の検出](../apps/lite/Visibility.cs)で手前の不透明窓とディスプレイ範囲を判定する。完全に隠れたタイルは更新を止めて 3 秒後に休止を試す。実画面で編集中の休止防止と、32 px だけ再表示したときの再読み込みなしの取得再開を確認した。
- [x] [C# ホスト](../apps/lite/Refresh.cs)が更新時刻と表示状態を渡し、[信頼済み UI](../apps/lite/refresh.mjs)が共通の traffic と auto-refresh を評価する。同じ窓の列でアカウント・操作別の取得枠を共有する。
- [x] L08 の実窓で別の窓から受け取った取得枠を確認した。[更新時計の試験](../tests/lite-refresh.test.mjs)で収納中も期限を保つことを確認した。
- [x] 通信応答を優先し、取得できない項目だけ [observe](../packages/guest/src/observe.ts) の pageRates を使う。重複計上を防ぐ。非表示時は更新を止めてから休止を試し、復帰時は可視性を再判定する。
- [x] [単体試験](../tests/lite-refresh.test.mjs)で解除時刻のみの 429、手動枠の取り置き、古い応答、間隔調整、停止中の残り時間と通知更新の保留を検証した。
- [x] [裏読みと切り替え](../apps/lite/Replacement.cs)を実装。[実画面試験](../apps/lite/VerifyRecovery.cs)で個別リストの上下 2 往復と最新順検索の通信未開始 2 回の後、次の更新で復旧することを確認した。空応答によるリセット、ポインター滞在中の操作、非表示時の中止、HTTP 404 と描画待ちの期限切れ（45 秒、実測 45,063 ms）での表示維持も確認した。
- [x] [Native AOT 版の実画面試験](../apps/lite/VerifyTiming.cs)でページの 1 秒タイマーを止め、完全遮蔽中の取得が 0 件、32 px の再表示でホームの取得が再開することを確認した。表示中と判定されたままタイマーが止まる場合に備え、[共通ゲスト](../packages/guest/src/guest.ts)に Lite からの更新判定を追加した。Electron が送る従来の合図の条件は維持する。
- [x] [通信中の更新制御](../apps/lite/NetworkWait.cs)を同じ実画面で確認した。ホームの応答を 10 秒保留しても要求は 1 件で、別の検索通信では元の表示を解除しない。次の取得は表示後 6,812 ms（設定 5 秒）。2 回目は 18 秒の上限を超えて応答を保留し、描画安定を含む 19,547 ms で操作を戻した。さらに 7.5 秒間の重複取得は 0 件で、応答後に更新が再開した。
- [x] [通知テスト](../tests/topics.mjs)の初回既読と未読増加を Lite の実画面で再現した。初回既読は 1 回、未読の減少で再取得せず、増加時に間隔 0 秒の通知列を再取得した。
- [ ] 実際の X で取得できたヘッダー名だけ記録する。現時点ではローカルの模擬応答を使った。
- [x] [Native AOT 版の短時間試験](lite-refresh-smoke.jsonl)では 4 列・24 列の各デッキを全列表示、2 列表示、全列非表示で各 6 秒測定した。全条件で取得した列数が表示列数と一致し、非表示列の取得は 0 件だった。
- [x] [24 列中 2 列表示の性能比較](lite-l06-performance.md)で毎分 24 回の取得が揃った 60 秒 × 5 周の CPU 時間は 546.73 → 437.40 ms/分（20.0% 減、目標 10% 以上）。復帰 50 回の p95 は両版 31 ms（上限 34.1 ms）。Lite の CPU は 2 列固定の追加測定を使用した。
- [x] [表示確定から 2.5 秒後の定常負荷](lite-refresh-split.md)は全条件 5 周で表示列ごとに毎分 12 件。24 列中 2 列の CPU 時間は 765.53 → 390.62 ms/分、復帰 p95 は 35 → 32 ms。全 4 列は Lite の更新判定をまとめ、変更前 437.49 → 変更後 203.12 ms/分。
- [ ] [従来の表示直後からの 60 秒](lite-device-checks.md)は初回取得と次の確認周期の位置で取得数が変わる。端末全体の消費電力量は未確認。

## L07　閲覧、検索、投稿操作をつなぐ

**ユーザー判断で合格。POST-02 と POST-03 は確認待ちのまま L08 に進む。**

- [x] L06 後に Panels、Guest、Input から既存のフィルター、ホーム、検索、投稿画面を呼ぶ。地域取得やプロフィール表示に必要な別ページも対象にする。
- [x] 単体で設定の優先順位、引用と返信の判定、IME 変換中のキー処理を照合する。実窓で固定高を含む列の均等割り、列間移動、リスト名の補完を確認する。
- [x] 実画面で同じ投稿を 2 列に並べ、片方だけ絞り込む。試験ページで別アカウントを選び、投稿要求がそのアカウントで 1 回だけ発生する。外部へ投稿しない。
- [x] [同じ投稿群の絞り込み後の描画](lite-l07-performance.md)は各 50 回の p95 が Electron 94.9 ms、変更前 Lite 94.3 ms、変更後 Lite 94.6 ms。上限 104.39 ms 以内。

[配置・投稿](../apps/lite/VerifyReading.cs)と[閲覧・検索](../apps/lite/VerifyTimeline.cs)をローカル応答で確認した。13 件中 11 件の期待結果を確認。POST-02 は OS のメニュー、クリップボードと外部ブラウザーの連携、POST-03 は実際の X カードと本人確認を含む操作が確認待ち。外部への投稿、フォロー、解除は行っていない。

## L08　複数窓でタイルを移動する

- [x] [デッキの復元](../apps/lite/Windows.cs)、標準タイトルバーによるスナップ、[トレイ](../apps/lite/Tray.cs)、[窓間移動](../apps/lite/Transfer.cs)を実装した。同じ WebView2 の親窓を切り替える。
- [x] [サイズ変更の競合](../tests/tiles.test.mjs)、[最後の列の移動](../tests/workspace.test.mjs)、[画面構成変更後の座標補正](../tests/lite/PositionTests.cs)を検証した。
- [x] [実窓試験](../apps/lite/VerifyWindows.cs)で 3 窓のうち 2 窓の復元、下書き、共有ログイン、削除後の編集、再起動後の最大化と通常位置、最前面とサイドバー設定を確認した。96 DPI の切り離しと戻しで再読込は 0 回。入力とスクロール位置 173 px を保持した。見出しへの入力と Esc は WebView2 のテスト入力を使い、移動先の指定は共通 UI のドラッグ処理を呼んだ。
- [ ] 試験環境の作業領域は 1 つ。DECK-08・09 の複数画面補正と Windows 標準スナップ、TILE-07・09 の異なる DPI 間の移動と取消は[手動確認](specs/manual.md#deck-08)が残る。Web タイルの保持は L10 で確認する。
- [x] [ドロップから描画までの p95](lite-l08-performance.md) は Electron main 63.70 ms、Lite は 50 回ずつ 2 起動で 64.20 ms と 65.70 ms。どちらも上限 70.07 ms 以内。保存に失敗した場合に元の窓と入力状態に戻ることも確認した。

**ユーザー判断で合格。DECK-08・09、TILE-07・09 は確認待ちのまま L09 に進む。**

**L08 合格時点の検証状況**　13 件中 9 件を確認し、4 件を確認待ちとした。Release Native AOT の `--windows`、`--verify`、`--reading`、`npm run check`、Node 158 件（Linux 配布物の 1 件をスキップ）、.NET 22 件が合格。実アカウントや外部投稿は使用していない。

Electron の [複数窓試験](../tests/multiwindow.mjs)と [タイル試験](../tests/tiles.mjs)の `testDeckTransfers()` 単独実行は成功した。タイル試験全体は [投稿 109 に戻る処理](../tests/timeline-heads.mjs#L256)で 3 秒を超え、L08 で 2 回、比較用の L07 共通 UI でも 1 回失敗した。比較後に L08 を再ビルドし、UI のハッシュが比較前と一致することを確認した。

## L09　画像と動画を保存する

- [x] [Media](../apps/lite/Media.cs) と [Bridge](../apps/lite/Bridge.cs) で [wire-media](../packages/core/src/wire-media.ts) の URL と分割転送を受ける。保存設定と送信元を確認し、Windows のファイル選択画面で保存先を決める。
- [x] [受信側の単体試験](../tests/lite/MediaTests.cs)で文書、URL、128 MiB の上限、順序、Base64、取消、遷移、タイムアウト時の一時ファイル削除を確認した。
- [x] [実窓試験](../apps/lite/VerifyMedia.cs)で同じ投稿の 2 窓のうち片方だけを縮小し、動画拡大中の更新停止と再開を確認した。保存を一度取り消し、再試行で 640 × 320 の PNG を開いて画素を検査した。投稿位置を 140 px ずらして閉じると元の表示位置に戻った。保存先選択と Explorer 呼び出し、CDN 応答は試験用に置き換えた。
- [x] [32 MiB の JSON 転送](lite-l09-performance.md)はダイアログ待ちを除く 50 回の p95 で、変更前の main が 1,708.6 ms、Lite は 572.5 ms。上限 2,050.32 ms 以内で、全回のファイル内容が一致した。共通の Base64 変換を最適化した後の Electron は参考値 303.3 ms。

回帰試験では `npm run check`、`npm test`（158 件合格、1 件スキップ）、.NET Release（36 件合格）、`node tests/wire-ui.mjs`、Lite の Native AOT 版で `--media`、`--reading`、`--windows` が通った。`--verify` は初回に通知の未読数増加後の再読み込みでタイムアウトした。コードを変更せず単独で再実行すると、既読処理 1 回と再読み込みを含めて全項目が通った。初回の原因は未特定。

ユーザー判断で L09 は合格。その後の[実機試験](lite-device-checks.md)で Windows の保存ダイアログと Explorer、実際の配信元からの保存の 2 件を確認した。

## L10　Web タイルと拡張の対応範囲を確定する

- [x] [WebTiles](../apps/lite/WebTiles.cs) で通常の Web ページを X 用ブリッジから分離した。HTTP と HTTPS のアドレス入力、戻る・進む、窓間移動後のページと履歴、ホストへのメッセージ遮断を[実窓で確認](../apps/lite/VerifyWeb.cs)した。
- [x] [Extensions](../apps/lite/Extensions.cs) のプロファイル別設定、再読み込みと削除取消を[単体で検証](../tests/lite/ExtensionTests.cs)した。
- [x] 赤と青の実窓で [MV3 の試験用拡張](../apps/lite/VerifyExtensions.cs)を開いた。ポップアップとワーカーの対象が一致せず、撮影も拒否されたため、拡張 UI は非公開。EXT-01〜04 は未対応として残した。
- [ ] [ストア版の個別試験](store-extensions.md#lite-の対応範囲)は実物未確認。拡張を提供しない機能差を許容するかは配布前に判断する。
- [x] [拡張なしの Web タイル追加から初回描画](lite-l10-performance.md)までの p95 は main 139.0 ms、Lite 143.8 ms と 136.8 ms（各 50 回）。上限 152.9 ms 以内。

`npm test` は 158 件合格、1 件スキップ、.NET Release は 39 件合格。`node tests/web-tile.mjs` と Lite の Native AOT 版の `--web`、`--windows`、`--media`、`--reading` を実行した。コントローラーの準備を早めた後は `--web`、`--windows` と性能試験を再実行した。

ユーザー判断で L10 は合格。当時は拡張機能の EXT-01〜04 を未対応とし、後に[対応した](store-extensions.md#lite-の対応範囲)。

## L11　Windows 配布候補を検証する

- [x] [L01〜L10 の結果と配布判断](lite-l11-release.md)を整理した。[ZIP 作成](../scripts/lite/package.ps1)、[ヘルプ](../apps/lite/Help.cs)、[更新](../apps/lite/Portable.cs)は Lite 専用。通常の検証用 ZIP はオンライン更新無効。
- [x] [単体試験](../tests/lite/UpdateTests.cs)で別製品、CPU 違い、別の配布元、破損、容量超過、不正な展開先を拒否した。
- [x] ランタイム導入済み x64 の[実窓試験](../tests/lite/release.mjs)で Electron との共存、更新取消、別フォルダーへの試験更新、Lite だけの削除を確認した。
- [x] WinGet の確認画面と引数、フィードの失敗・再試行・準備完了・再起動をローカルで検証。軽量版ゲストとフィルター用スクリプトを同梱し、展開後の 4 列とワード指定を確認した。
- [ ] WinGet の実パッケージ更新と承認済み HTTPS 配布元での通信は未確認。通常 ZIP は両経路を無効とする。
- [ ] x64・ARM64 のクリーン導入と Runtime 不足時の実機確認、ARM64 の発行・更新・削除、[ヘルプの外部操作](specs/manual.md#help-01)が残る。実配布は別途承認後に行う。
- [x] [x64 の計測](lite-l11-release.md#性能の再確認)で 再梱包後の Lite ZIP は 7.61 MB。画像を保存しない版でも T1 は初回と再起動の両方で合格。再梱包前の測定で 24 列中 2 列固定の Private Bytes は 66.9% 減、CPU は 51.1% 減、復帰 p95 は 34 → 32 ms。全列固定で同一取得数を確認し、4 列と 24 列の CPU は基準内。
- [x] [タイトルバー統合後の起動](lite-start-caption.md)は T1・T2 ともユーザー判定で合格。初回・再起動・配置なしの初回で T1 は Electron 未満、T2（4 枚）は Electron + 200 ms 以内。旧基準の測定経過は [起動と後続列の準備](lite-start-preparation.md)を参照。
- [ ] [表示列数切り替え直後](lite-refresh-split.md)の取得数にばらつきがある。定常時は 5 周一致。ARM64 の性能、追加ランタイム未導入時の取得量、消費電力量は未確認。

**ユーザー判断で L11 は合格。実際の更新経路と、クリーン環境・ARM64・ヘルプの実機検証の 2 件は確認待ち。公開は保留。** [共通仕様の残件、配布形式と実機の制約](lite-l11-release.md)を確認し、実配布は別途承認後に行う。
