# TimelineDeck 共通仕様

[仕様の更新手順](workflow.md)と[開発ガイド](../development.md)も参照してください。

**版は ID ごとに管理します。** 「仕様」は現在の仕様版、各ホストの数字は対応済みの仕様版です。`未実装` または仕様版より小さい数字が移植対象です。実装があっても実環境での判定が残る場合は `確認待ち` とし、[手動確認の手順](manual.md)に条件を記録します。
初版は Electron 版 `1.0.0-alpha.7` の主要な振る舞いをコードと既存テストから整理しました。各実行の結果は PR や CI に残します。

## ローカル画面と X のページ

[Boot と Snapshot](../../packages/core/src/model.ts) の `revision` は実行中の状態の順序を表します。下表の仕様版とは独立しています。

X のページに渡す権限はローカル画面の [window.deck](../../packages/web/src/deck.d.ts) と権限を分けます。メッセージの送信元を受信側でも確認します。
[遷移先の判定](../../packages/core/src/layout.ts)では HTTPS の www 版と mobile 版も許可します。タイルのゲスト処理を開始する条件は HOST-03 に従います。

| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |
| --- | --- | --- | --- | --- | --- | --- |
| HOST-01 | 1 | 起動応答が版 2、続く通知が 3、2、変更応答が 4、続く通知が 4、5 の順に届く。 | 画面が採用する版は 2、3、4、5。古い通知と重複を捨て、購読解除後は通知しない。起動応答より先に新しい通知が複数届いた場合は、購読時に最新だけを渡す。 | 1 | 1 | [購読と変更応答](../../tests/host.test.mjs)、[Lite と共通の JSON 購読](../../tests/wire.test.mjs) |
| HOST-02 | 1 | タイルを削除した後に、削除前のレイアウトが届く。 | 現在のデッキに存在し、アカウントも一致するタイルだけを表示する。削除済みのデッキは開かない。 | 1 | 1 | [レイアウト](../../tests/host.test.mjs)、[Lite の古い配置](../../apps/lite/Verify.cs)、[削除した窓](../../apps/lite/VerifyWindows.cs) |
| HOST-03 | 1 | ローカル画面と外部ページを開き、外部ページや子フレームからアプリの操作を試す。 | X のページから `window.deck` やホストの実行環境にアクセスできない。タイル用のゲスト処理は [許可した二つのオリジン](../../apps/electron/src/guest.ts)（`https://x.com` と `https://twitter.com`）のメインフレームでのみ開始する。 | 1 | 1 | [ページの分離](../../tests/views.mjs)、[子フレーム](../../tests/accounts.mjs)、[遷移先の判定](../../tests/host.test.mjs)、[Lite の外部文書と子フレーム](../../apps/lite/Verify.cs)、[ゲストの接続条件](../../tests/wire.test.mjs) |
| HOST-04 | 1 | 登録前のログイン画面に、別アカウントのレイアウトも届く。検索画面を閉じた後に古い検索結果が届く。 | ログインは追加中のアカウントだけを表示する。閉じた検索画面を通常のタイルとして再表示しない。 | 1 | 1 | [画面の照合](../../tests/host.test.mjs)、[Lite](../../tests/lite/accounts.mjs) |
| HOST-05 | 1 | デッキ A の画面から別のデッキ B を送信元として変更を要求する。 | 変更を拒否し、アカウントやデッキの状態を変えない。拒否した操作で画面に新しい状態を配信しない。 | 1 | 1 | [変更要求](../../tests/accounts.mjs)、[応答](../../tests/host.test.mjs)、[Lite の送信元検査](../../apps/lite/Verify.cs) |
| DEMO-01 | 1 | アカウント登録前にデモ投稿を追加してブックマークし、設定を書き出して再起動する。 | その場で投稿と反応を表示する。デモ投稿は設定ファイルに含めず、再起動すると初期の投稿に戻る。 | 1 | 1 | [デモと保存](../../tests/storage.mjs)、[Lite の書き出しと再起動](../../tests/lite/storage.mjs) |

## アカウントとデッキ

| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |
| --- | --- | --- | --- | --- | --- | --- |
| ACCOUNT-01 | 1 | アカウント A を二つのデッキで使い、一方に B のタイルも置く。 | A のログイン状態を両デッキで共有し、B から分離する。A を削除すると、全デッキの A のタイル、保存済み検索、アプリ内のログイン情報を消去し、B は維持する。 | 1 | 1 | [分離](../../tests/views.mjs)、[共有](../../tests/multiwindow.mjs)、[削除](../../tests/model.test.mjs)、[再起動後の Cookie](../../tests/accounts.mjs)、[Lite](../../tests/lite/accounts.mjs) |
| ACCOUNT-02 | 1 | デッキのメインアカウントを変更し、別のアカウントで検索を保存する。 | ほかのデッキのメインアカウントは変わらない。検索は選んだアカウントにだけ保存し、同時に保存した別の検索も残す。 | 1 | 1 | [同時編集](../../tests/workspace.test.mjs)、[検索](../../tests/views.mjs)、[Lite](../../tests/lite/accounts.mjs) |
| ACCOUNT-03 | 1 | アプリ全体にブラウザーを指定し、A だけに「システムの既定」を明示してリンクを開く。 | A は OS の既定ブラウザーを使い、個別設定のないアカウントはアプリ全体の指定を使う。 | 1 | 1 | [優先順位](../../tests/workspace.test.mjs)、[ブラウザー選択](../../tests/views.mjs)、[Lite](../../tests/lite/accounts.mjs)、[Lite 実ブラウザー](../../tests/lite/browsers.mjs)、[手動](manual.md#account-03) |
| AUTH-01 | 1 | ログインで別の認証方法を選択し、登録完了後にデッキ作成を選ぶ。 | X が有効にした選択肢だけを使える。新しいアカウントをデッキ作成画面で選択し、既存デッキや全体の既定値は維持する。 | 1 | 1 | [模擬認証と登録](../../tests/views.mjs)、[Lite](../../tests/lite/accounts.mjs) |
| AUTH-02 | 1 | 実際の X にログインし、同じセッション保存先で再起動する。 | 有効なセッションでは同じアカウントで再開し、新たに追加する別のアカウントとは認証状態を分ける。 | 確認待ち | 確認待ち | [ログイン画面](../../tests/login.mjs)、[手動](manual.md#auth-02)、[Lite](../../tests/lite/accounts.mjs) |
| POST-01 | 1 | メインアカウント A のデッキで B を選び、投稿画面で Ctrl + Enter を押す。 | 送信成功の確認まで投稿画面を保つ。成功後、メインに戻す設定がオンなら次回は A、オフならこのデッキでは B で開く。 | 1 | 1 | [送信](../../tests/views.mjs)、[投稿先の変更](../../tests/workspace.test.mjs)、[Lite 実窓](../../apps/lite/VerifyReading.cs) |
| POST-02 | 1 | 投稿の一部を選択し、右クリックでコピー、本文コピー、X 検索、ウェブ検索を行う。 | コピーと検索は選択した文字列を使い、本文コピーは投稿全体を使う。空白や & を含む検索語も保持する。 | 1 | 確認待ち | [メニュー](../../tests/views.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs)、[手動](manual.md#post-02) |
| POST-03 | 3 | 狭いタイルで投稿者、引用元、本文や返信先の @ユーザー名リンクにポインターを置き、再表示した補助カードでフォローし、解除をキャンセルしてから確定する。 | X のカードを優先し、補助カードは読み込み中と取得結果を表示する。@ユーザー名とリンク先が一致する場合はリンク先のプロフィールを表示し、通常のクリックも維持する。再表示にはログイン別のキャッシュを使う。本人の操作ボタンを確認できた場合だけ、タイルのアカウントで操作する。解除は確認後に実行する。 | 1 | 確認待ち | [カード](../../tests/profile-card.mjs)、[実行元](../../tests/incremental.mjs)、[手動](manual.md#post-03)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| POST-04 | 1 | 投稿時刻の横の検索ボタンを有効にし、ある投稿から直前の投稿を検索して閉じる。 | その投稿者のリポストを含め、投稿時刻より前を最新順で検索する。検索を開いて閉じるだけでは保存済み検索を増やさない。 | 1 | 1 | [検索条件と保存](../../tests/desktop.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| DECK-01 | 1 | 三つのデッキのうち一つをしまい、残りをまとめて閉じて復元する。 | まとめて閉じた二つだけを戻す。閉じる前の新規投稿の下書きはアプリを終了するまで残る。 | 1 | 1 | [復元対象と下書き](../../tests/multiwindow.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs) |
| DECK-02 | 1 | 設定画面を開いた後、別のウィンドウで対象のタイルやデッキを削除してから編集を確定する。 | 削除された対象を復活させず、別のデッキにも変更を流用しない。 | 1 | 1 | [遅れて届く変更](../../tests/workspace.test.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs) |
| DECK-03 | 1 | 最大化して終了し、画面構成を変更して再起動する。 | 最大化状態と通常時の位置や大きさを別々に復元する。画面外になる場合は移動を優先し、収まらない場合に縮小する。 | 1 | 1 | [座標](../../tests/visibility.test.mjs)、[再起動](../../tests/desktop.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs)、[Lite 配置](../../tests/lite/PositionTests.cs) |
| DECK-04 | 1 | 非表示のデッキを改名して並べ替え、表示中のデッキを削除する。 | 並べ替えでは表示対象を変えない。削除後は残った先頭のデッキを選ぶ。最後の一つの削除は拒否する。 | 1 | 1 | [デッキの操作](../../tests/workspace.test.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs) |
| DECK-05 | 1 | 前回開いた一覧に重複や削除済み ID がある状態で起動する。 | 存在するデッキを一度ずつ開く。閉じたデッキの位置は保持する。配置ファイルが壊れていれば現在のデッキを既定位置に開く。 | 1 | 1 | [配置の復元](../../tests/positions.test.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs)、[Lite 配置](../../tests/lite/PositionTests.cs) |
| DECK-06 | 1 | 同じウィンドウでデッキを切り替え、狭い画面で設定を開く。 | 切り替え前の左上位置を保ち、切り替え先の幅を最小幅以上にする。設定画面は作業領域内に収める。 | 1 | 1 | [サイズ](../../tests/positions.test.mjs)、[切り替え](../../tests/multiwindow.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs) |
| DECK-07 | 2 | デッキを二つ開き、片方のサイドバー上部で幅・固定・最前面表示を変更して再起動する。 | 操作したデッキだけに反映し、再起動後も各デッキの設定を復元する。旧版の共通設定は各デッキの未設定項目に引き継ぐ。 | 2 | 2 | [デッキ別設定](../../tests/workspace.test.mjs)、[移行](../../tests/storage.test.mjs)、[複数ウィンドウ](../../tests/multiwindow.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs) |
| DECK-08 | 1 | デッキや設定画面を移動またはリサイズし、画面上端やタスクバーに重ねて操作を終える。 | 作業領域に収まるように移動し、収まらない場合だけ縮小する。複数画面にまたがって全体が見える配置は維持する。 | 1 | 確認待ち | [設定画面](../../tests/desktop.mjs)、[125% 表示](../../tests/scaling.mjs)、[複数画面](../../tests/visibility.test.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs)、[Lite 配置](../../tests/lite/PositionTests.cs)、[手動](manual.md#deck-08) |
| DECK-09 | 1 | Windows のスナップを有効にし、デッキのタイトルバーの余白を画面の端や隅までドラッグする。 | 上端では最大化し、左右の端や四隅では Windows が指定する領域に収まる。操作後の位置補正で配置が崩れない。 | 確認待ち | 1 | [Lite 実機](../lite-device-checks.md)、[手動](manual.md#deck-09)、[分割時のサイズ](../../tests/positions.test.mjs)、[Lite の補正](../../apps/lite/Windows.cs) |

## タイルの配置と表示

| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |
| --- | --- | --- | --- | --- | --- | --- |
| TILE-01 | 1 | 高さを固定したタイルを含むカラムを均等割りし、タイルを別のカラムに移す。 | 同じカラムの幅を共有し、固定した高さとタイルの ID を維持する。均等割りの対象は固定していないタイルだけ。 | 1 | 1 | [配置](../../tests/tiles.test.mjs)、[画面操作](../../tests/tiles.mjs)、[Lite 実窓](../../apps/lite/VerifyReading.cs) |
| TILE-02 | 1 | アカウントごとに画像や絞り込みの設定を変更し、個別設定済みのタイルも含めて一括適用する。 | 通常はタイル、アカウント、全体の順に設定を優先する。一括適用では対象範囲の下位の個別設定を解除し、範囲外は保つ。 | 1 | 1 | [設定の継承](../../tests/workspace.test.mjs)、[表示](../../tests/filters.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| TILE-03 | 1 | 選択中のタイルで Ctrl + Shift + ↓ を押す。テキストの編集中と IME の変換中にも同じ操作をする。 | 通常は下方向の最寄りの過去の先頭に移動する。編集中や変換中はタイルを移動せず、入力を優先する。 | 1 | 1 | [キー判定](../../tests/model.test.mjs)、[移動](../../tests/tiles.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| TILE-04 | 1 | 上下の境界をドラッグ中に、別の画面でタイルの順序を変えるか高さを固定し、古いドラッグ結果が届く。 | 古いサイズ変更を一括で退け、新しい順序と固定した高さを保持する。 | 1 | 1 | [競合時の高さ](../../tests/tiles.test.mjs)、[Lite の共通処理](../../apps/lite/deck.mjs) |
| TILE-05 | 1 | タイルを縦積みし、Ctrl を押して番号を表示する。 | 表示順に番号を振り、拡大率を変更しても各タイルのページを重ねない。Ctrl を離すと番号を隠す。 | 1 | 1 | [配置と番号](../../tests/tiles.mjs)、[Lite の配置と番号](../../apps/lite/Verify.cs) |
| TILE-06 | 1 | リストの見出しが表示されない状態でページのタイトルが変わり、続けてタイルに名前を付ける。 | ページからリスト名を補い、未読数や末尾のサービス名は除く。利用者が決めた名前は、その後のページタイトルの変更で上書きしない。 | 1 | 1 | [リスト名の取得](../../tests/views.mjs)、[Lite 実窓](../../apps/lite/VerifyReading.cs) |
| TILE-07 | 1 | タイルの見出しまたはサイドバーの項目を別のデッキにドラッグする。どのデッキにも重ならない場所にもドロップする。 | 移動先には同じデッキ内と同じ挿入線を表示し、線の位置に列を挿入するか、タイルを縦に積む。ウィンドウ外ではタイルの見出しを名前にして新しいデッキを開き、タイルのアカウントをメインアカウントにする。タイルにアカウントが紐付いていない場合は、移動元のデッキのメインアカウントを引き継ぐ。どちらも X と Web のページを再読み込みせず、スクロール位置と入力中の内容を保つ。 | 1 | 確認待ち | [挿入位置と切り離し](../../tests/tiles.mjs)、[配置とアカウントの継承](../../tests/workspace.test.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs)、[手動](manual.md#tile-07) |
| TILE-08 | 1 | デッキの最後のタイルを移動するか閉じる。 | ほかにデッキがあれば、空になったデッキのウィンドウを閉じてデッキを削除する。ほかにデッキがなければ空のまま残す。 | 1 | 1 | [ウィンドウと保存結果](../../tests/tiles.mjs)、[最後のデッキ](../../tests/workspace.test.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs) |
| TILE-09 | 1 | タイルをすべてのデッキの外にドラッグし、画面端まで動かす。ドロップするか、デッキ内に戻すか、Esc で取り消す。 | 新規デッキが開く位置と大きさを半透明の枠で示す。枠はフォーカスを奪わず、デッキ内に戻すかドラッグを終えると消える。ドロップした場合だけ枠と同じ位置と大きさでデッキを開く。 | 1 | 確認待ち | [新規デッキのプレビュー](../../tests/tiles.mjs)、[Lite 実窓](../../apps/lite/VerifyWindows.cs)、[手動](manual.md#tile-09) |
| MEDIA-01 | 1 | 動画を拡大し、元の投稿の配置が変わった後に閉じる。 | 拡大中は対象のタイルだけ更新を一時停止する。閉じると元の投稿の位置に戻る。 | 1 | 1 | [メディア](../../tests/media.mjs)、[実行元](../../tests/views.mjs)、[Lite 実窓](../../apps/lite/VerifyMedia.cs) |
| MEDIA-02 | 1 | 保存を有効にして拡大した動画のフレーム保存をキャンセルし、もう一度保存する。 | キャンセルではファイルを作らず、再操作できる。成功時は元の動画解像度の PNG を保存し、その場所を表示する。 | 1 | 1 | [フレーム保存](../../tests/media.mjs)、[実行元](../../tests/views.mjs)、[Lite 実窓](../../apps/lite/VerifyMedia.cs)、[分割転送](../../tests/lite/MediaTests.cs) |
| MEDIA-03 | 1 | 同じ投稿の画像、動画、リンクを一つのタイルだけで縮小表示する。 | 対象タイル内で本文や操作ボタンとの位置関係を保ち、ほかのタイルの表示は変えない。 | 1 | 1 | [添付メディア](../../tests/home-words.mjs)、[Lite 実窓](../../apps/lite/VerifyMedia.cs) |
| FILTER-01 | 1 | タイルで有効な禁止ワードと許可ワードの両方に一致する投稿を受信する。 | 禁止を優先して隠す。許可だけに一致した投稿は広告、リポスト、地域、言語の条件にかかわらず表示する。 | 1 | 1 | [正規表現](../../tests/words.test.mjs)、[優先順位](../../tests/home-words.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| FILTER-02 | 1 | ワードに一致しない引用付きの返信を、地域と言語で絞り込む。 | 全体、引用、返信の各条件をすべて満たす場合だけ絞り込みを通過する。制限した項目の値が不明なら「不明」の選択が必要。 | 1 | 1 | [組み合わせ](../../tests/filters.test.mjs)、[表示](../../tests/filters.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| FILTER-03 | 1 | タイルごとに異なるワードを有効にし、別ウィンドウで検索する。 | 各タイルには選択した禁止ワードと許可ワードだけを渡し、独立した検索画面にはタイルのワード設定を引き継がない。 | 1 | 1 | [ページへの設定](../../tests/host.test.mjs)、[選択の維持](../../tests/words.test.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| HOME-01 | 1 | 同じアカウントのホームを二つ開き、片方のタブとリポスト表示を変更する。 | タブの選択とリポストの非表示は対象タイルだけに反映する。リポストの非表示だけで引用や元の投稿を隠さない。 | 1 | 1 | [ホーム](../../tests/home-words.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |
| HOME-02 | 1 | 選択したトピックのスヌーズが X で解除された後にホームを表示し、その後アプリで選択を外す。 | 対象アカウントで選択中かつスヌーズが解除されたものだけを再設定する。選択を外すと再設定を止め、X に残っているスヌーズは期限まで残す。 | 1 | 1 | [スヌーズ](../../tests/topics.mjs)、[Lite 実窓](../../apps/lite/VerifyTimeline.cs) |

## 更新と休止

| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |
| --- | --- | --- | --- | --- | --- | --- |
| REFRESH-01 | 1 | ホーム、個別リスト（`/i/lists/数字`）、検索語のある最新順の検索（`f=live`）で更新時刻を迎える。 | 新着を差分取得する。取得中に同じ要求を重ねず、表示完了を基準に次の間隔を計る。通知以外で間隔を 0 秒にしたタイルは自動取得しない。 | 1 | 1 | [対象](../../tests/model.test.mjs)、[時計](../../tests/refresh.test.mjs)、[差分取得](../../tests/incremental.mjs)、[Lite の通信と間隔](../../apps/lite/VerifyTiming.cs)、[Lite のリストと検索](../../apps/lite/VerifyRecovery.cs)、[Lite の更新判定](../../tests/lite-refresh.test.mjs) |
| REFRESH-02 | 1 | 通知の未読件数が初回 2、次に 2、1、3 と変化する。 | 最後の増加で該当アカウントの通知を更新する。間隔 0 秒でも対象になる。閲覧中などで停止していれば再開を待つ。 | 1 | 1 | [未読判定](../../tests/host.test.mjs)、[通知](../../tests/topics.mjs)、[Lite 実画面](../../apps/lite/Verify.cs)、[Lite 更新判定](../../tests/lite-refresh.test.mjs) |
| REFRESH-03 | 1 | 同じアカウントと取得操作を複数のデッキで使う。上限 5 回、残り 4 回、取り置き 50% とする。 | 取り置きは切り上げて 3 回。自動取得に使える残り 1 回を共有し、二重に使わない。100% では自動取得だけを止める。 | 1 | 1 | [取得枠](../../tests/refresh.test.mjs)、[共有](../../tests/multiwindow.mjs)、[Lite の複数窓](../../apps/lite/VerifyWindows.cs)、[通信中の取り置き](../../tests/lite-refresh.test.mjs) |
| REFRESH-04 | 1 | 読み返し中に無操作時間の上限にも達し、その後マウスを動かす。 | 無操作による停止だけを解除する。停止中は取得せず、残り時間は 5 秒まで進め、すでに 5 秒未満ならその値を保つ。 | 1 | 1 | [残り時間](../../tests/refresh.test.mjs)、[停止の重複](../../tests/incremental.mjs)、[Lite の停止理由と残り時間](../../tests/lite-refresh.test.mjs) |
| REFRESH-05 | 1 | 通常のタイルが完全に隠れ、3 秒後に再び一部が見える。 | 隠れている間は自動取得を停止する。3 秒間隠れたページは休止し、再表示時は再読み込みせず復帰する。投稿の編集中は休止しない。 | 1 | 1 | [可視範囲](../../tests/visibility.test.mjs)、[休止と復帰](../../tests/freeze.cjs)、[Lite 実画面](../../apps/lite/Verify.cs)、[タイマー停止時の部分露出](../../apps/lite/VerifyTiming.cs) |
| REFRESH-06 | 1 | 更新まで 30 秒あるタイルのデッキを閉じ、10 秒後に再び開く。 | ページとスクロール位置を保ち、残り約 20 秒で再開する。期限切れ、自動更新オフ、通知の各タイルは開き直すと読み込む。 | 1 | 1 | [期限](../../tests/refresh.test.mjs)、[復元](../../tests/multiwindow.mjs)、[Lite の再表示](../../apps/lite/VerifyWindows.cs)、[通知列](../../apps/lite/Verify.cs) |
| REFRESH-07 | 1 | 新着で先頭が変わり、短い更新が何度か続く。 | 最初の旧先頭は保存する。以降は前回の保存位置からタイルの高さ以上離れた位置を追加し、最新 3 件を残す。 | 1 | 1 | [履歴](../../tests/timeline-heads.test.mjs)、[移動](../../tests/tiles.mjs)、[Lite の短い更新と履歴移動](../../apps/lite/VerifyTimeline.cs) |
| REFRESH-08 | 1 | 個別リストか最新順の検索で、差分取得の通信が 2 回連続で始まらない。 | 次の更新時刻に裏で読み直し、表示の準備ができてから切り替える。通信が成功して新着が 0 件のときは差分取得を続ける。 | 1 | 1 | [復旧](../../tests/incremental.mjs)、[Lite の復旧](../../apps/lite/VerifyRecovery.cs) |
| REFRESH-09 | 1 | タイルを自動で再読み込み中に、ポインターをタイルに移す。 | 切り替えを保留し、現在のページを維持する。読み込みに失敗した場合や、45 秒以内に表示の準備ができない場合も元のページを残す。 | 1 | 1 | [切り替え](../../tests/views.mjs)、[表示の維持](../../tests/incremental.mjs)、[Lite の切り替え](../../apps/lite/VerifyRecovery.cs) |
| REFRESH-10 | 1 | 同じ取得枠で 60 秒と 120 秒のタイルに 1.5 倍の調整が必要になる。 | 表示と実際の取得間隔を 90 秒と 180 秒に延ばす。ほかの取得枠のタイルには影響しない。 | 1 | 1 | [調整](../../tests/refresh.test.mjs)、[通信](../../tests/incremental.mjs)、[Lite の表示](../../apps/lite/VerifyWindows.cs)、[取得指示の時刻](../../tests/lite-refresh.test.mjs) |
| REFRESH-11 | 1 | リセット時刻が有効な取得制限の応答を受け、古い応答が後から届く。 | 同じ期間の残数を古い応答で増やさない。枠を使い切ったらリセットまで待ち、復帰時の要求を分散する。 | 1 | 1 | [応答順と再開](../../tests/refresh.test.mjs)、[Lite の残数と要求分散](../../tests/lite-refresh.test.mjs) |
| POWER-01 | 1 | 読み返し中と先頭を表示中のタイルがある状態で、端末をロックまたはスリープさせて復帰する。 | ロックやスリープ中は自動取得を止め、復帰後もほかの停止理由が残るタイルは再開しない。 | 確認待ち | 確認待ち | [模擬イベント](../../tests/views.mjs)、[手動](manual.md#power-01)、[Lite の模擬復帰と読み返し](../../apps/lite/Verify.cs) |

## 設定の互換性

| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |
| --- | --- | --- | --- | --- | --- | --- |
| DATA-01 | 1 | 保存済み検索を共有していた旧形式を取り込み、保存後にもう一度読み込む。 | 各アカウントが独立した検索一覧を持ち、再読み込みで項目が重複しない。旧形式に保存先がなければ現在の保存先を使う。 | 1 | 1 | [旧形式の移行](../../tests/storage.test.mjs)、[Lite の移行](../../tests/lite-settings.test.mjs)、[再起動](../../tests/lite/storage.mjs) |
| DATA-02 | 1 | 既存設定がある状態で不正な JSON を選び、次に有効な設定を復元する。 | 不正な設定は元のファイルを上書きしない。有効な設定で置き換えるときは元の内容をバックアップし、再起動後も復元した設定を使う。 | 1 | 1 | [復元](../../tests/storage.mjs)、[入力検証](../../tests/storage.test.mjs)、[Lite](../../tests/lite/storage.mjs) |
| DATA-03 | 1 | 設定をエクスポートし、別の保存先を選ぶ。 | 設定 JSON に Cookie や拡張機能本体を含めない。保存先の指定だけで既存のセッションを移動しない。 | 1 | 1 | [エクスポートと保存先](../../tests/storage.mjs)、[Lite](../../tests/lite/storage.mjs) |
| DATA-04 | 1 | 復元用 JSON を選択し、別の JSON を選び直してから古い選択で確定しようとする。 | 古い選択は適用せず、元の設定を保つ。16 MiB を超える JSON や不正な内容を選択した場合も直前の選択を無効にする。 | 1 | 1 | [復元の選び直し](../../tests/storage.mjs)、[Lite](../../tests/lite/storage.mjs) |
| DATA-05 | 1 | 起動時に設定ファイルを解析できない。 | 元の内容を別名で保存し、バックアップ名を画面に通知してデモ状態で起動する。 | 1 | 1 | [起動時の保護](../../tests/storage.mjs)、[Lite](../../tests/lite/storage.mjs) |
| DATA-06 | 1 | プロファイルとセッションの保存先を分け、設定を再度エクスポートする。 | 設定本体は固定の場所に残り、出力内容は現在の保存済み設定と一致する。キャンセル時は書き出さない。 | 1 | 1 | [書き出しと再起動](../../tests/storage.mjs)、[Lite](../../tests/lite/storage.mjs) |
| DATA-07 | 1 | 旧版の設定だけが残る状態で初回起動し、次回起動時にも旧版の設定が残っている。 | 初回に限り旧設定を取り込み、旧プロファイルや明示したセッションの保存先を維持する。次回は移行済みの設定を上書きしない。 | 1 | 未実装 | [旧版からの移行](../../tests/storage.test.mjs) |

## 拡張機能と配布版

拡張機能と更新は、対応する機能を提供するホストや配布形式で確認します。
移植先で利用できる API や配布方法は別途決定します。

| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |
| --- | --- | --- | --- | --- | --- | --- |
| EXT-01 | 1 | 既存の A と B で有効な拡張機能の既定をオフにし、C を新規登録する。その後 B だけ無効、C は有効にする。 | 既定を変えた直後は A と B だけで有効。個別変更後は A と C だけで有効。A を削除して再起動しても B と C の選択を保つ。 | 1 | 1 | [アカウント別の適用](../../tests/accounts.mjs)、[Air の設定単体試験](../../tests/lite/ExtensionTests.cs)、[Air 実画面](../../apps/lite/VerifyAddonSettings.cs) |
| EXT-02 | 1 | 拡張機能の削除確認でキャンセルする。 | ファイルを残し、各アカウントでの有効状態を維持する。 | 1 | 1 | [削除の中止](../../tests/accounts.mjs)、[Air の削除取消試験](../../tests/lite/ExtensionTests.cs)、[Air 実画面](../../apps/lite/VerifyAddonSettings.cs) |
| EXT-03 | 1 | 赤と青の Web タイルで順に拡張を開く。赤だけ別のポップアップを指定する。 | ポップアップとワーカーが同じタイルを識別する。変更は赤だけに反映する。`activeTab` 権限で開いたタイルの色だけを撮影でき、権限のない拡張には撮影機能を渡さない。 | 1 | 1 | [タイル別の操作と撮影](../../tests/web-tile.mjs)、[Air のタイル別の操作と撮影](../../apps/lite/VerifyExtensions.cs) |
| EXT-04 | 2 | ストア版 GoFullPage で縦 4,000 px のページを撮影し、Image Downloader で青い画像を選ぶ。システム既定と変更したフォルダーに保存し、毎回確認を有効にしてキャンセルと保存を試す。 | 自動クリックでは保存しない。直接保存は同名ファイルを残して連番を付ける。確認をキャンセルするとファイルは残らない。PNG にページ末尾の赤い帯、または 128 × 128 px の青い画像が含まれる。保存先と毎回確認の設定は再起動後も維持する。 | 2 | 2 | [画像の確認と保存](../../tests/store-extensions.mjs)、[保存先の設定](../../tests/storage.mjs)、[Air の実物試験](../../apps/lite/VerifyStore.cs)、[Air の対応範囲](../store-extensions.md#lite-の対応範囲) |
| HELP-01 | 1 | 環境情報をコピーし、ライセンスと設定フォルダーを開く。 | 環境情報はアプリと実行環境の版、OS、CPU の種類に限る。ライセンスはプロファイル側に用意し、設定フォルダーは固定の保存先を開く。 | 1 | 確認待ち | [外部操作の引数](../../tests/storage.mjs)、[Lite の操作先](../../apps/lite/VerifyRelease.cs)、[手動](manual.md#help-01) |
| UPDATE-01 | 1 | ZIP 更新の候補を照合し、対象外の CPU、異なる配布元、チェックサム不一致、取得中の容量超過を試す。 | 該当する安定版だけを候補にする。対象外の配布物は拒否し、容量超過時は取得を打ち切る。照合に失敗したファイルを展開しない。 | 1 | 1 | [配布物の選択と取得](../../tests/model.test.mjs)、[ZIP の展開](../../tests/portable.mjs)、[Lite](../../tests/lite/UpdateTests.cs) |
| UPDATE-02 | 1 | 新しい ZIP 版への更新を中止し、次に承認する。 | 中止すると現行版を維持する。承認して照合が成功したら別のフォルダーから新版を起動し、旧フォルダーを残す。 | 確認待ち | 1 | [手動](manual.md#update-02)、[Lite の試験更新](../../tests/lite/release.mjs) |
| UPDATE-03 | 1 | パッケージ管理での更新先を確認し、キャンセルと承認を試す。 | 承認した場合だけ指定 ID の更新処理を起動し、アプリを終了する。 | 確認待ち | 確認待ち | [Lite の確認画面と引数](../../tests/lite/release.mjs)、[手動](manual.md#update-03) |
| UPDATE-04 | 1 | 更新フィードを設定した配布版で更新を確認する。 | 最新版、通信失敗、更新準備完了を区別する。準備完了後の再起動で更新を適用する。 | 確認待ち | 確認待ち | [Lite の試験応答と再起動](../../apps/lite/VerifyRelease.cs)、[手動](manual.md#update-04) |
