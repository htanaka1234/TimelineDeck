# Electron の Windows ARM64・Linux 対応とタイル休止の実装計画

Windows ARM64 で配布物を検証し、Linux でデッキを開いて使えるようにする。多数の列を隠したときの負荷を下げ、表示中の列の更新と、再表示時の読み位置を守る。

## 取り込み順と依存関係

基点はローカルの `main`、`af8a0b7`。取り込み順の案は T1、W1、L1、L2、T2、T3。独立した行は先行作業を待たずに着手できる。共通ファイルは取り込み済みの変更を反映して再検証する。

| PR | 分岐元・前提 | 主な変更先 | 完了時に確認できること |
| --- | --- | --- | --- |
| T1 | main | tests | 隠した列の負荷と復帰時間を再測定できる |
| W1 | main | scripts、tests、Windows CI | ARM64 の配布物を識別して実行できる |
| L1 | main | Electron の desktop、visibility、main | Linux で最小化したデッキに戻れる |
| L2 | L1 | scripts、tests、Linux CI | 展開した Linux 版だけで起動できる |
| T2 | T1 | views、更新テスト | 休止列ごとに全列を数え直す処理が減る |
| T3 | T1、L1、T2 | visibility、遮蔽テスト | 判定できない環境や消灯中の走査が減る |

Linux 初版は Ubuntu 24.04 LTS x64 の X11 と Wayland、tar.gz 配布を提案する。Linux ARM64、パッケージ管理への登録、自動更新、他アプリによる遮蔽の厳密な判定は初版の合格条件から外す。Windows と macOS では既存の遮蔽判定を維持する。L1、L2、T2、T3 は実画面での操作を利用者が確認してから取り込む。W1 でインストール操作を変える場合も同様とする。

## 調査で確認した制約

- [Windows のパッケージ処理](../scripts/package.mjs) は対象 CPU 用の Koffi と [window.dll](../scripts/windows.mjs) を選ぶ。[CI](../.github/workflows/ci.yml)、[実行ファイルの選択](../tests/executable.mjs)、[インストール試験](../tests/installer.ps1) は x64 固定。`npm run installer` はビルドとインストーラー作成に同じ対象 CPU を明示していない。
- [デッキの最小化](../apps/electron/src/desktop.ts) は次のイベントループで窓を閉じる。[最後の窓を閉じた後の常駐](../apps/electron/src/main.ts) はトレイの生成結果に依存する。Linux でアイコンを操作できるかは未確認。
- [watchVisibility](../apps/electron/src/visibility.ts) は 300 ms ごとに確認する。Linux ではネイティブの遮蔽情報がなく、[macExposed](../packages/platform/src/mac-window.ts) が画面矩形を返す。Wayland では[窓の位置に制約がある](https://www.electronjs.org/docs/latest/api/browser-window#wingetposition)。[画面ロックのイベント](https://www.electronjs.org/docs/latest/api/power-monitor#event-lock-screen-macos-windows)も Linux では前提にできない。
- [views.ts](../apps/electron/src/views.ts) は通常列にだけ [TileLifecycle](../apps/electron/src/tile-lifecycle.ts) を作る。自動取得を止めた後、連続して 3 秒隠れた列を CDP で休止する。下書き、読み込み途中、差し替え準備中の例外を維持する。Web タイルの更新とページ破棄は今回の最適化対象外。
- [tickRefresh](../packages/core/src/auto-refresh.ts) は休止中も更新間隔の計算で全窓の需要を読む。各窓の `demand` が全列を走査するため、対象列数と総列数の積に比例する処理がある。CPU 負荷に占める割合は未測定。

### 更新時計の確認

[RefreshClock](../packages/core/src/refresh.ts) に 30 秒間隔、非アクティブ、倍率 1、待ち時間 0 を与えた。初回から 30 秒後の残り時間は毎秒呼ぶと 5 秒、初回と最後だけなら 24 秒だった。1 回に進む時間の上限が 5 秒なので、毎秒の処理を丸ごと止める案は採用しない。閉じたデッキの `park` と `resume` は別の期限管理を維持する。

次の一時プローブはリポジトリ直下で実行できる。ファイルを作らない。

```sh
node --input-type=module -e "import {RefreshClock} from './packages/core/src/refresh.ts'; for(const s of [1,30]){const c=new RefreshClock();let t;for(let i=0;i<=30;i+=s){c.start(30,false,1000+i*1000);t=c.update(1,0,false,()=>false)}console.log(s,t.timer.remaining)}"
```

## 検証ルール

各 PR で単体、実機、性能をすべて確認する。失敗時は変更を分離して同じ条件で再試験する。実機がなければ未検証のまま残す。検証記録にはコミット、OS、CPU、Electron、表示方式、コマンド、ログ、計測値を残す。

性能の基準値は各変更の前に同じ端末の最新 main で採る。新しい配布先で main の配布物がない場合は同じ環境の main の開発版を使う。起動不能なら失敗を記録し、初めて動いた版を暫定基準として明記する。異なる CPU 間で速度を比較しない。以下の数値は合格基準案で、実測した改善率ではない。

ローカルの固定ページで 4 列と 24 列を用意する。全表示、2 列だけ表示、全非表示を各 60 秒、順序を入れ替えて各 5 回測る。全表示は全列に表示領域があることを確認する。必要なら複数窓に分け、比較間で構成を固定する。CPU はメインプロセスの CPU 時間、メモリはアプリ全体の常駐量、通信はテストサーバーの取得件数を記録する。復帰は再表示から最初の描画確認までを 50 回測り、95 パーセンタイルを比較する。全 PR で常駐量の中央値が 10% 超増えるか、復帰が 100 ms 超遅くなれば差し戻す。

## T1　休止前後の計測を再現する

- [ ] main から分岐し、計測を追加する前に現行の `npm test` と `npm run test:freeze` を記録する。
- [ ] `tests/freeze.cjs` の固定ページを再利用し、`tests/tile-perf.cjs` に計測を追加する。時刻、表示列数、CPU 時間、常駐量、取得件数、復帰時間を JSON に出す。製品には計測タイマーを追加しない。
- [ ] 単体で `tests/refresh.test.mjs`、`tests/tile-refresh.test.mjs`、`tests/guest-refresh.test.mjs`、`tests/visibility.test.mjs` を実行する。短時間の非表示、期限直前、閉じたデッキの違いを確認する。
- [ ] 実機で動画と下書きを別々の列に置く。2 秒で戻すと休止せず、3 秒経過後は動画列だけが休止する。一部を戻すと再読み込みせず同じ位置に戻る。隣の列は取得を続ける。
- [ ] 性能は main の同じシナリオを外部のプロセス計測で先に記録する。計測ありで CPU 時間の中央値が 5% 超増えたら採取頻度を下げる。非表示確定後の新規自動取得は 0 件とし、開始済みの通信と投稿は除く。

## W1　Windows ARM64 の配布経路を通す

- [ ] main から分岐する。`scripts/windows.mjs` と同じ条件で ARM64 用 MSVC と SDK を確認する。
- [ ] `package.json`、`.github/workflows/ci.yml`、`tests/executable.mjs`、`tests/installer.ps1` に対象 CPU を通す。既存の x64 ジョブを残す。別ジョブで `npm run package -- arm64`、`npm run zip -- -Architecture arm64`、`pwsh -File scripts/installer.ps1 -Architecture arm64` を実行する。各ジョブの出力を分離する。
- [ ] 単体で x64 と arm64 の成果物選択と不正値の拒否を確認する。ZIP を展開し、アプリ本体、`resources/window.dll`、`resources/koffi.node` の PE Machine がすべて ARM64 であること、ZIP と Setup の SHA-256 がそれぞれのチェックサムファイルと一致することを確認する。
- [ ] ARM64 Windows の隔離した利用者環境で ZIP と Setup の両方を起動する。アプリ内の `process.arch` が `arm64` で、初回クリック、IME、拡大、遮蔽、画面オフと復帰が動くことを確認する。`tests/views.mjs --packaged` と `tests/scaling.mjs --packaged` を Node で実行する。既存の登録を保護するインストール試験のガードを維持する。
- [ ] 性能は同じ ARM64 端末で main の手動ビルドと比較する。プロセス生成から初期画面描画までを 10 回測り、中央値が 10% 超遅くなれば差し戻す。クロスビルド成功だけで ARM64 検証済みとしない。

## L1　Linux でデッキの復帰経路を確保する

- [ ] main から分岐し、X11 と Wayland の両方で `npm start` の初回起動、最小化、再起動を記録する。
- [ ] `packages/platform/src/native.ts` と `apps/electron/src/{desktop,main,visibility}.ts` を変更する。Linux 初版では最小化で窓を閉じず、最後の窓を閉じると終了する。トレイ常駐を無効にし、標準の窓枠を使う。更新フィードや Windows 向けの更新操作を出さない。
- [ ] Linux では窓内のクリップ、最小化、非表示、スリープを使う。外部の窓位置が不明なときは表示扱いにする。Electron 45.7.0 の型定義では Wayland の `minimize` 通知はクライアント側の操作に限られる。OS 側の最小化とアプリ内操作を分けて通知を記録し、観測できない最小化、ロック、消灯の検出は保証しない。窓のフォーカス喪失だけでは止めない。
- [ ] 単体で `tests/visibility.test.mjs` に停止理由の重複と解除順を追加する。最後の理由が消えるまで取得しないことを確認する。
- [ ] 実機でトレイなしの環境から最小化してタスク一覧で戻す。列の一部をスクロールで戻し、取得再開と下書き保持を確認する。最後の窓を閉じてプロセスが残らず、再起動で設定が戻ることを確認する。操作レビューを受ける。
- [ ] 性能は main と同じ固定ページで最小化または非表示を検出した後の新規自動取得が 0 件、表示中の CPU 時間の中央値が 10% 超増えないことを確認する。

## L2　Linux x64 の展開版を検証する

- [x] L1 の復帰試験が通ってから着手する。
- [x] `scripts/package-linux.mjs`、`package.json`、`tests/executable.mjs`、`.github/workflows/linux.yml`、`docs/development.md` を変更する。Linux 上で `@electron/packager` に `linux` と `x64` を渡す。Windows と Mac のネイティブ資材や更新設定を含めず、実行権限を保つ tar.gz と SHA-256 を作る。
- [x] 単体で `npm run check` と `npm test` を実行する。新設の `npm run package:linux` で作成し、別ディレクトリへ展開する。配布物を欠いた場合に `--packaged` が開発版へ切り替わらず失敗することを確認する。
- [ ] CI では Xvfb とウィンドウマネージャーで展開版の起動を確認する。実機では X11 と Wayland の一般ユーザーで起動し、ログイン状態の保持、複数窓、保存、最小化、復帰を確認する。サンドボックス無効化を配布手順に含めない。操作レビューを受ける。
- [x] 性能は L1 取り込み後の main の開発版と比較する。初期画面描画までの 10 回の中央値が 10% 超遅くなれば原因を調べて再検証する。

### L2 の確認結果

`f1a7d3f` を基点に、WSL2 の Ubuntu 24.04 x64、Electron 45.7.0 で [展開版の試験](development.md#展開版の試験) を実行した。X11 と Wayland で別の一時フォルダーへ展開し、通常起動、2 窓、設定とテスト用 Cookie の復元が成功した。Xvfb と Fluxbox では最小化・復元と `node tests/timeline-loads.mjs --packaged` も成功した。GitHub Actions、本物の X アカウント、実デスクトップでの利用者レビューは未確認。

Xvfb で開発版と展開版を起動順を入れ替えながら各 10 回測定した。最初の各 1 回はウォームアップとして除外した。毎回新しいプロファイルで、Playwright の起動開始から最初の列名が表示され、描画フレームを 2 回待つまでを測った。中央値は開発版 490.5 ms、展開版 481 ms。範囲は順に 445～581 ms、431～526 ms。10% の悪化は観測しなかった。

## T2　休止中の更新需要をまとめて計算する

- [x] T1 の結果と CPU プロファイルで `sessions.demand` の走査負荷を確認する。寄与が小さければ変更を見送り、記録した最大の負荷を再調査する。
- [ ] `apps/electron/src/views.ts` の 1 秒ごとの同一処理内で、全窓の `clock.demand` をプロファイルと操作別に一度だけ合算する。休止対象の時計が非アクティブになった後の値を使う。処理をまたいで保存しない。通常の取得判断、通知、予算消費は従来どおりにする。
- [ ] 単体で `tests/tile-refresh.test.mjs` と `tests/refresh.test.mjs` に複数窓、同一アカウント、別操作、制限解除を追加する。変更前後で各秒の残り時間、取得順、回数を一致させる。休止中に取得枠を消費しない。
- [ ] 実機で 2 窓を開き、片方だけ隠してから復帰する。`tests/topics.mjs` で初回既読が 1 回、別画面の未読増加時だけ追加取得となることを確認する。操作レビューを受ける。
- [ ] 性能は T1 の 24 列中 2 列表示で main と比較する。全列の需要走査が窓ごとに毎秒 1 回以下となり、メインの CPU 時間の中央値が 10% 以上減らなければ採用を見送る。全表示時の 5% 超の悪化も不可とする。

### T2 の負荷調査

**候補の採用は見送った。** 限度情報がないときは需要の取得を省き、必要な場合は休止列の時計を進める直前に、全窓の需要をプロファイルと操作別にまとめる候補を試した。Windows の `tests/topics.mjs` で初回既読と未読増加時の再取得を確認した。

`f1a7d3f` と候補のそれぞれで、T1 の計測を 24 列中 2 列表示に絞り、連続した 60 秒を 5 区間測った。測定中のメインプロセスの CPU 時間を比較した。各区間で表示列からの取得は 24 件、休止列からは 0 件だった。

| 対象 | 各区間の CPU 時間、ms | 中央値、ms |
| --- | --- | ---: |
| 変更前 | 366.008、235.786、155.265、169.543、138.987 | 169.543 |
| 候補 | 346.693、212.405、142.216、145.583、154.176 | 154.176 |

中央値の差は 9.1% で、採用条件の 10% に届かなかった。先に変更前、次に候補を測定した。別の仮想画面での検証と一部時間が重なり、各区間で時計の通知数も変わるため、差をすべて需要計算の効果とはみなせない。全表示の比較と復帰 50 回の試験には進まなかった。

WSL2、Ubuntu 24.04、Electron 45.7.0、Xvfb と Fluxbox の組み合わせで、24 列のうち 2 列を表示した。固定ページは 120 秒の設定で新着ボタンを出し、X の利用枠ヘッダーは返さない。集計部分の計測には製品ビルドの一時コピーを使い、各区間の経過時間を `process.hrtime.bigint()` で記録した。

| 休止からの時間 | 需要集計の回数 | 集計の合計時間 | 更新時計の通知回数 | 通知処理の合計時間 |
| --- | ---: | ---: | ---: | ---: |
| 0～60 秒 | 1,392 | 2.49 ms | 1,392 | 42.40 ms |
| 60～120 秒 | 1,392 | 1.27 ms | 1,216 | 34.68 ms |
| 120～180 秒 | 1,392 | 0.89 ms | 72 | 3.23 ms |

どの区間でも休止列の時計は 1,320 回進んだ。残り 5 秒に達すると [reportTimer](../apps/electron/src/views.ts) が同じ値の再送を省くため、通知が大きく減る。計測した通知時間はメインプロセスで送信を呼び出す区間だけで、受け手の描画時間を含まない。次に調べる対象は [各列の時計表示](../packages/web/src/ui.tsx) を維持しながら、同じ秒に発生する通知をまとめた場合の効果とする。

## T3　不要な遮蔽判定を止める

- [ ] T1、L1、T2 の採否を確定し、直前の main を再計測する。
- [ ] `apps/electron/src/visibility.ts` で Linux の定期走査を外す。Windows と Mac ではロック、消灯、スリープ中の走査を止め、解除直後に再判定してから取得を許す。他窓に覆われただけのときは 300 ms の走査を維持し、フォーカスが変わらない再露出も拾う。
- [ ] 単体で `tests/visibility.test.mjs` に解除直後も別窓が覆っている場合を追加する。古い判定で取得が一瞬再開しないことを確認する。
- [ ] 実機で Windows の `tests/views.mjs` による電源通知試験、Mac の `npm run test:mac:occlusion`、Linux の最小化と復帰を実行する。Mac の Dock と内部描画窓を除外し、手前の別デッキで左列だけを隠す。右列の取得継続と、左列の一部再表示による復帰を確認する。操作レビューを受ける。
- [ ] 性能は main と同条件で走査呼び出しを数える。停止確定後の 60 秒で不要な定期走査が 1 回でもあれば失敗とする。Windows と Mac の部分再表示から可視判定までの 95 パーセンタイルが 500 ms を超えたら差し戻す。

## T1・W1・L1 の実装記録

実行方法は [開発手順](development.md#タイル休止の計測) に記載した。次の結果は `af8a0b7` からの作業ツリーで確認した。未完了の実機確認と性能比較は各 PR のチェックリストに残す。

| 対象 | 確認したこと | 残る確認 |
| --- | --- | --- |
| T1 | Windows x64 の Electron 45.7.0 で動画、下書き、2 秒で戻す操作、デッキを閉じて戻す操作が成功。短時間計測で 4 列と 24 列の各 3 条件とも非表示列の新規取得は 0 件。各構成で 2 回ずつ描画復帰を確認 | 60 秒 × 5 回と復帰 50 回による本計測、計測負荷の判定 |
| W1 | Windows の対象 CPU 選択と CI のテストが成功。既存 x64 ZIP の SHA-256、展開した 75 ファイルと 3 バイナリの CPU 種別を確認 | Windows ARM64 ジョブの実行、実機操作、起動時間 |
| L1 | WSL2 Ubuntu 24.04 x64 の X11 と Wayland で休止・復帰と最後の窓での終了を確認。Xvfb と Fluxbox で最小化・復元の通知も必須にして成功 | 実デスクトップのタスク一覧からの復帰、ログイン設定の保持、負荷比較、利用者レビュー |

通常の Linux 起動ではトレイを作らない。再オープン試験だけは `--test-deck --test-tray` でプロセスを残す。Linux で使わない 300 ms の遮蔽走査は L1 で除いた。T3 では Windows と Mac の走査停止条件が残る。

休止試験の静的ページと性能計測用のページは分けた。後者には取得を繰り返すボタンがある。共用するとデッキを閉じる瞬間に更新中となり、ページを保持する条件が変わり得る。

## 着手前の検証記録

Windows x64、Node.js 24.15.0 で次の既存テストは 35 件成功、失敗とスキップは 0 件。上記の時計のプローブも実行した。ARM64 用 MSVC は `vswhere` の検索で見つからなかった。配布物の作成、実機での操作、負荷比較は未実施。

```sh
node --test tests/visibility.test.mjs tests/guest-refresh.test.mjs tests/tile-refresh.test.mjs tests/refresh.test.mjs
```
