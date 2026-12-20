# Electron の動作を保ちながらホストを追加できるようにする

React UI と X ページに注入するコードを分ける。各ホストは必要な契約だけを実装し、Electron は既存の IPC と通信監視を使い続ける。WebView2 と Android 向けには JSON で動くアダプターと検証用の接続先までを作る。ネイティブアプリの実装と配布は今回の範囲外。

## 統合順と変更範囲

調査基準はローカルの `main` の `19834dc`。PR 番号は計画内の仮番号。統合順は 01 → 02 → 03 → 04 → 05 → 06 → 07。01、03、05 は main から独立して開始できる。ほかは下表の先行 PR が入った main から開始する。

| PR | 必要な PR | 主な変更範囲 | 完了時に使えるもの |
|---|---|---|---|
| 01 | なし | packages/web、packages/dom、依存検査 | UI と注入処理で共有する DOM 関数 |
| 02 | 01 | packages/web、packages/guest、Electron の各 preload | React を含まない注入用の入口 |
| 03 | なし | core の deck と model、Electron の preload、web の呼び出し元 | 必須機能だけで起動できるデッキ |
| 04 | 03 | core の wire と deck、テスト用 preload | JSON 経由で動くデッキ |
| 05 | なし | core の refresh、traffic、auto-refresh と Electron の views | 通信監視の有無に応じた更新判断 |
| 06 | 02、04、05 | guest、core の layout と wire、テスト用ホスト | 注入処理の JSON 通信と監視の代替経路 |
| 07 | 06 | guest の media、core の媒体型と wire、Electron の保存処理 | URL、直接転送、分割転送による保存 |

各 PR は対応テストと必要な仕様書も変更できる。01 と 03 は UI の import、03 と 05 は core の公開設定が重なり得る。統合後に依存検査を再実行する。操作が変わる 03、06、07 は画面での確認結果を添え、利用者のレビューを経てマージする。

## Windows での検証記録

ローカルの 19834dc と変更後を比較した。Node.js 24.15.0 と Electron 45.7.0 を使用した。PR 番号は作業単位で、リモートの PR は作成していない。下のチェックリストは手順として残し、実行結果をこの表に記録する。

| 作業 | 確認結果 |
|---|---|
| 01、02 | 分離直後の esbuild の minify 出力は変更前とハッシュまで一致した。ui は 590035 バイト、guest は 241283 バイト、about は 5883 バイト、snooze は 4502 バイト。React と注入処理の依存分離を dependencies.test.mjs で検査する。 |
| 03 | 最小ホストで設定を開閉し、非対応の Web タイルが保存されてマウントされないことを確認した。Electron の窓間移動、拡張、設定復元、別窓での同時編集も確認した。 |
| 04 | 通信の重複、順序逆転、タイムアウト、破棄、未対応機能を wire.test.mjs で検証した。wire-ui.mjs では実際の React 画面で設定変更と再読み込みを確認した。 |
| 05、06 | アカウントと操作ごとの制限、未読通知、電源復帰、ページの fetch と XHR、429 と解除を検証した。リセット時刻だけ読めた場合も期限を尊重する。 |
| 07 | 直接転送で PNG 保存とキャンセル、JSON で一時ファイルの破棄、PNG の復号、640×360 の MP4 再生を確認した。録画用のテストウィンドウは GPU を無効化した。通常起動の GPU 設定は変更していない。 |

全体レビューで、未対応の操作をショートカットから呼べる問題と、設定を同じ窓で開いたときにネイティブ表示が残る問題を修正した。JSON 接続の初期設定を最初の購読まで保持し、URL 保存の受信処理とキャンセル時の後始末を追加した。

19834dc の実画面でも写真ボタンは通常時 2,2,28 だった。旧期待値 8,8,34 は動画用だったため、写真の検査を直した。Windows では、画面端の通知と描画の両方を待ち、最前面指定が親窓に反映されてから設定を開くようにテストを修正した。

`npm run check`、`npm test`（140 件すべて合格）、`npm run test:storage` が成功した。`npm run test:ui` はビルドから wire-ui.mjs まで通しで終了コード 0。Windows がテストランナーへのフォーカス移動を拒否したため、別プロセスからフォーカスを取り戻す検査はスキップされた。

### 性能の比較

同一端末で予熱後に各30回計測した p95 を示す。ローカルの固定データで検査し、実際の X の応答時間や端末ごとの性能は含まない。01 の出力サイズ以外は、各 PR を個別にチェックアウトせず変更全体と基準版を比較した。

| 対象 | 基準 | 変更後 |
|---|---:|---:|
| ローカルの X ページ読み込みから rendered 通知 | 220.2 ms | 237.9 ms |
| 同じデモ投稿で boot 呼び出しから最初の sync | 31.7 ms | 34.7 ms |
| 設定変更から revision の更新 | IPC 0.2 ms | JSON 0.3 ms |
| 自動更新の許可、要求開始、終了を1万回 | 2.17 ms | 2.24 ms |
| ローカル fetch の応答本文取得 | 監視なし 0.9 ms | 監視あり 0.7 ms、追加要求なし |
| 32 MiB の Electron 直接転送 | 61 ms | 50 ms |

32 MiB の JSON 分割転送は 48 KiB 単位で 683 回の確認応答を行い、一時ファイルへの書き込みを含めて p95 は 1881.8 ms だった。直接転送は受信時のサイズ検査までを測った。受信側の RSS 増加量の最大値は転送ごとの受信時サンプルで、基準版の直接転送が 142.9 MiB、変更後の直接転送が 142.2 MiB、JSON が 86.7 MiB。保存ダイアログの待機と利用者が選んだ保存先への書き込みは含まない。

macOS の遮蔽検査、WebView2 と Android のネイティブ接続、実際の X で読めるヘッダー、利用者による操作レビューは未確認。ホストの対応版は変更していない。

## 実装前の確認と共通の合格条件

- [ ] 各 PR の開始時に基準となる main の SHA、OS、Node、Electron、テスト用データを記録する。実装前に新しい振る舞いを検出するテストを用意し、既存動作の比較には同じ入力を使う。
- [ ] 各 PR で `npm run check` と `npm test` を実行する。実画面欄のファイル名は `npm run build` 後に `node tests/ファイル名` で実行する。新しい接続経路はテスト起動時だけ選択可能にする。通常起動の Electron でも同じ操作を確認する。
- [ ] 性能は各欄の計測を変更前の main で先に行う。同一端末、同じローカル応答、同じ入力で予熱後に各30回測る。時間は p95、メモリはピーク増加量を記録する。比較先のない新経路は同じ操作の Electron 直接経路を基準にする。以下の閾値は計画上の仮値で、実測値ではない。失敗時は計測条件と原因を調べる。
- [ ] 各 PR に単体、実画面、性能の結果を残す。未確認の項目は空欄にする。回帰した PR は単位ごと戻し、後続の依存 PR を止める。既存の設定ファイル形式は変えない。
- [ ] [仕様更新手順](specs/workflow.md)に従う。動作が変わる場合は同じ PR で仕様、テスト、必要な日英の操作説明を更新する。現在の [仕様検査](../scripts/specs.mjs) は Electron と WebView2 が対象。Android の対応欄は実機検証の導入時に追加する。模擬ホストの結果で対応版を上げない。

## PR 01　共有する DOM 関数を切り出す

- [ ] 前提は main のみ。[web の公開入口](../packages/web/package.json) の ui、guest、about、snooze を esbuild の `bundle: true, write: false, metafile: true` で個別に調べる。調査時に ui と guest の両方が読み込んだファイルは次の5本。
- [ ] `packages/web/src` の `selection.ts`、`site-font.ts`、`scrollbar.ts`、`timeline-heads.ts`、`column-resize.ts` を `packages/dom/src` に移す。関数の動作は変えない。DOM 型を使うコードを core に入れない。
- [ ] dom の package.json と tsconfig、web の依存宣言、ルートの lockfile、[依存検査](../tests/dependencies.test.mjs)を更新する。dom の依存先は core のみにする。移動元の再エクスポートは残さない。
- [ ] 単体で許可依存と各入口の解決を確認する。実画面では `tiles.mjs` と `views.mjs` でデモと X タイルの列幅、スクロール、投稿選択を確認する。不足する操作はシナリオに追加する。
- [ ] 性能は同じ esbuild 設定で ui と guest の出力バイト数を main と比較する。いずれかが 2% 超増えたら失敗。

## PR 02　注入処理を独立したワークスペースに移す

- [ ] 01 の後に `packages/guest` を作る。guest、about、snooze の各入口と、media、post-layout、timeline-cover、timeline-filter、home-tabs、profile-card、notifications を移す。home-tabs は snooze も使う。
- [ ] guest の依存先は core と dom に限る。web には React UI、HTML、CSS、deck.d.ts を残す。各 package.json、tsconfig、lockfile、依存検査、日英の開発ガイドを更新する。
- [ ] `apps/electron/src/{guest,about,snooze}.ts` の参照先を変更する。[build.mjs](../scripts/build.mjs) の出力名と [guest.ts](../apps/electron/src/guest.ts) のメインフレーム・オリジン検査は維持する。各注入入口はブラウザー向けにも単独でバンドルできるようにする。
- [ ] 単体で注入用バンドルに React、Electron、web が入らず、ui に guest が入らないことを確認する。実画面で `views.mjs`、`accounts.mjs`、`filters.mjs`、`topics.mjs` を実行する。X のフィルターと通知が動き、子フレームや外部ページに deck 権限が渡らないことを確認する。
- [ ] 性能は `views.mjs` でローカルページの読み込み開始から最初の rendered 通知までを計測する。main 比で 10% かつ 20 ms を超える増加を失敗とする。

## PR 03　DeckHost の必須操作を決め、呼び出し元を移行する

- [ ] 前提は main のみ。[deck.ts](../packages/core/src/deck.ts)、[model.ts](../packages/core/src/model.ts)、[preload.ts](../apps/electron/src/preload.ts)、web の deck.d.ts と各 TSX、直接呼び出す tests を同じ PR で変更する。
- [ ] 必須の案は起動と変更の `boot/change/onSnapshot`、表示の `sync/command/onSignal`、画面遷移の `navigate/panel/onPanel/link`。navigate は同じ画面での移動を保証する。panel は画面内でも開閉できるようにし、[ui.tsx](../packages/web/src/ui.tsx) の closePanel が常に tools を必要とする依存を解く。
- [ ] 任意機能は `capabilities` 内のメソッド群の有無で判定する。別窓・窓操作、窓間ドラッグ、保存先と復元、ダウンロード設定、ブラウザー選択、Web タイル、拡張、投稿メニュー、デモを分ける。tools と command の文字列を棚卸しし、任意操作が必須契約を経由して実行されないようにする。seed はテスト専用とし、[main.ts](../apps/electron/src/main.ts) の起動条件と合わせる。
- [ ] Boot と Info の窓状態、保存パス、デモ投稿も対応機能に寄せる。保存済みの非対応タイルは状態を保持し、理由を表示する。非対応の新規操作はメニュー、ショートカット、ドラッグの全入口で止める。窓内の並べ替えは維持する。
- [ ] createDeckClient は許可した操作だけを公開する。現状の onPosts の無条件購読を解消し、起動前の購読、revision の順序、解除処理、change の真偽値変換を保つ。旧 API と新 API の二重公開を残さない。
- [ ] 単体は `host.test.mjs` に最小ホスト、全機能、部分対応を追加する。実画面は最小構成で起動、設定の開閉、列幅変更、再読込を行う。未対応ボタンと例外がなく設定が残ること。通常構成は `npm run test:ui` と `npm run test:storage` で確認する。
- [ ] 性能はテスト画面で boot 呼び出しから最初の sync までを測る。通常構成で main 比 10% かつ 20 ms 超の増加を失敗とする。

## PR 04　デッキ用の JSON 通信を追加する

- [ ] 03 の後に `packages/core/src/wire.ts` と `wire-deck.ts`、core の exports、`tests/wire.test.mjs`、テスト用 preload と接続先を追加する。通常の Electron は既存の invoke、send、subscribe を維持する。
- [ ] 共通項目を `v, kind` とする。request は `id, method, params`、response は `id` と result または error、event は `name, payload` を持つ。引数は名前付きとし、値なしの成功は null とする。変更の省略と明示的な解除を区別する。JSON 化すると配列内の undefined は null に、ArrayBuffer は空オブジェクトになることを Node で確認済み。
- [ ] 接続先は文字列の送受信と破棄だけを担う。初回接続で版と対応機能名を確定し、必須操作を実装するアダプターを createDeckClient に渡す。購読開始から boot 完了までの通知を落とさない。任意機能は実装済みのものだけ広告する。
- [ ] 受信側で版、サイズ、方向、操作別の値と送信元を検証する。ローカル UI とゲストに別の許可リストを設ける。未対応版、未知の操作、重複応答、タイムアウト、再読込時の保留中の要求を処理する。変更要求は自動再送しない。
- [ ] 単体は直接経路と JSON 往復に同じ HOST-01、02 の入力を渡す。逆順応答、解除、破棄後の遅延応答と不正入力も試す。実画面はテスト用の文字列経路で React を起動し、別窓の変更と列幅変更を競合させる。最新版だけが残り、削除したタイルが復活しないこと。
- [ ] 性能は同じ状態の change 送信から該当 revision の反映までを測る。JSON 経路の p95 が main の直接経路より 16 ms 超遅ければ失敗。

## PR 05　レート制限の観測と自動更新の判断を分ける

- [ ] 前提は main のみ。[views.ts](../apps/electron/src/views.ts) の prepare、[traffic.ts](../packages/core/src/traffic.ts)、[refresh.ts](../packages/core/src/refresh.ts)、[auto-refresh.ts](../packages/core/src/auto-refresh.ts) と対応テストを変更する。
- [ ] 観測値を operation、status、limit、remaining、reset 時刻の数値に正規化する。時刻はミリ秒に統一する。profile と送信元はホストが解決する。RateLimits のアカウント別・操作別の集計、予約、同一期間で残数を増やさない処理を共用する。
- [ ] 要求を止める能力と応答を観測する能力を別に扱う。Electron は begin、end、キャッシュ除外、リダイレクト、失敗、preview と地域取得の処理を維持する。観測のみの経路で架空の inFlight を作らない。
- [ ] 単体は `traffic.test.mjs`、`refresh.test.mjs`、`host.test.mjs` で逆順応答、複数アカウント、429、予約枠を比較する。実画面は `timeline-loads.mjs` と `views.mjs` で同一アカウントの2列に制限応答を返す。別アカウントは更新を続け、対象はリセット後に分散して再開すること。
- [ ] 性能はローカルの固定応答列に対する要求判定の合計時間を Node の performance.now で測る。1万件当たり main 比 10% かつ 2 ms 超の増加を失敗とする。

## PR 06　ゲスト用 JSON 通信と監視できない場合の動作を検証する

- [ ] 02、04、05 の後に `packages/core/src/wire-guest.ts`、[layout.ts](../packages/core/src/layout.ts)、[guest-signals.ts](../packages/core/src/guest-signals.ts)、guest の入口と観測処理、テスト用ホストを変更する。ゲストには GuestMessages と許可済みの通知だけを渡す。ここで GuestHost の saveMedia を任意にし、guest の media.ts で未対応時は saveControls を表示しない。JSON 経路の保存は 07 で追加する。
- [ ] 接続単位で観測元を一つ選ぶ。ネイティブの応答があれば優先する。代替経路はテストページの fetch と XHR で、ページ側から読めるステータスと制限ヘッダーを確認する。通常の Electron には注入しない。観測用コードは本文や認証情報を読まず、URL を送信しない。ページを離れたら解除する。
- [ ] ホストは許可したメインフレームと現行のタイルを照合する。対象操作と数値を検証し、ページ由来の情報で既知の制限を緩めない。取得できない情報は不明とする。現行 readLimit は reset と limit を欠く 429 を採用しないため、別の一時停止期限を設ける。
- [ ] 初期案では期限不明の 429 で同一アカウント・操作の自動更新を60秒停止する。再発時は倍増し上限15分、正常応答で解除する。有効な既知の制限を優先する。観測不能時は設定間隔を守り、残数は不明と表示する。手動操作を妨げず、X 自身の通信停止や予約割合の保証を表示しない。
- [ ] 単体でヘッダーなし、期限切れ、二重通知、別タイルへの遷移、偽の送信元、停止中の未読通知を確認する。実画面でネイティブ監視を切ったテスト構成を使い、読める応答、読めない応答、429 を順に返す。取得回数と再開を確認する。通常構成で `views.mjs` と `topics.mjs` を再実行する。
- [ ] 性能は固定のローカル応答で要求開始からページ側の完了までを比較する。main 比で 5 ms 超の増加、または観測目的の追加 HTTP 要求が1件でもあれば失敗。

## PR 07　保存する媒体と転送手段を分ける

- [ ] 06 の後に core の layout、媒体型、wire-guest、guest の media、Electron の guest、views、main、[media.mjs](../tests/media.mjs) を変更する。JSON 経路でも転送手段が確定した場合にだけ saveMedia を公開する。
- [ ] 入力を URL 指定の image または mp4 と、バイト列指定の png または mp4 に分ける。結果は ok、cancel、error を維持する。Electron では ArrayBuffer をそのまま渡す。ホスト側で送信元、許可 URL、資格情報の不在、空データ、既存の 128 MiB 上限を検査する。
- [ ] JSON 専用接続では URL を優先する。フレームと録画は開始、分割データ、確定、中断の順で渡す。受信側が転送 ID と最大断片長を決める。各断片を Base64 にし、確認応答後に次を送る。受信側は順序、総バイト数、所有者を検査して一時ファイルに書く。キャンセル、切断、期限切れで破棄する。
- [ ] 単体でバイト一致、空、上限前後、順序違反、別タイルからの確定、途中切断を検証する。実画面は `views.mjs` 経由で画像、PNG フレーム、録画 MP4 を両経路で保存する。PNG の寸法と動画の再生を確認し、中止後に出力や一時ファイルが残らないことを確認する。
- [ ] 性能は同じ 32 MiB の入力で Electron の直接転送時間と受信側の RSS を計測する。直接経路が main 比 10% 超遅い場合、または分割経路のピーク増加量が main より 16 MiB 超大きい場合は失敗。

## 最終確認

- [ ] Windows で `npm run check`、`npm test`、`npm run test:ui`、`npm run test:storage` を実行する。テスト専用経路のシナリオも通常の検証に組み込む。非表示、電源復帰、拡大、通知既読の既存検査を残す。
- [ ] macOS でビルド後に `npm run test:mac:occlusion` を実行し、別窓による遮蔽と一部再表示での取得再開を確認する。
- [ ] WebView2 と Android の実機では、注入時期、ページからの応答情報の可視性、フレーム識別、文字列の上限、保存中の画面破棄を別途確認する。確認できない機能は広告しない。
