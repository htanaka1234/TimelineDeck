# ElectronとAirの共有SPAと復帰テスト

「設定」→「全般」→「タイムラインの画面を共有する（試験機能）」で有効にする。
初期値はオフ。デッキ内の対応タイルをアカウント単位でまとめる。縦積み、高さの異なるタイル、途中にWebタイルなどがある配置にも対応する。
ホーム、リスト、検索（話題・最新）、通知（すべて・＠ポスト）、ブックマークに対応する。
共有画面が停止したら一度だけ再起動する。起動失敗時や再発時は個別表示で先頭から読み込む。
再試行するには設定をオフにしてからオンにする。

## 個別表示との違い

| 機能 | 共有SPAでの動作 |
| --- | --- |
| 投稿フィルター | 広告、リポスト、禁止・許可ワードと優先順位、言語、国・地域、引用・返信の判定を従来のゲストと共有する。設定変更時に列ごとに再判定する。 |
| 投稿者の国・地域 | 表示中の対象列だけが照会する。同じアカウントの結果を再利用し、共有画面全体で最大40人を列順に交互に登録する。照会中は該当行が仮表示になる。 |
| 画像と本文 | ぼかし・縮小は列別。本文の横幅、文字サイズ、フォント、直前の投稿検索は共通設定に従う。 |
| ホーム | 初回表示で公式の「おすすめ」「フォロー中」タブを選択し、選択後のタイムラインを更新に使う。ホームの種類と閲覧位置は列ごとに保持する。 |
| 投稿欄とサイドバー | ホームの投稿欄と各列のナビゲーションは公式コンポーネントを利用する。左のナビゲーションは幅72pxのアイコン表示に固定する。設定変更は対象列に反映し、投稿欄を隠してもエディターを保持する。ホームは種類ごとに閲覧位置を記憶し、初回は先頭から表示する。再訪時の取得は公式のキャッシュ状態に従う。 |
| タイルの追加・削除・並べ替え | 同じアカウントの共有グループではタイルIDとURLで既存列を引き継ぐ。最後の1列になっても共有画面を残す。同じタイムラインの追加時は既存のデータを再利用し、新しい列は先頭から表示する。
| 引用動画 | サムネイルしかない引用では、操作元に移動してから引用先を開く。詳細の取得も直列化し、再生終了後に拡大表示を閉じると元の列へ戻る。 |
| 共有対象外 | 拡大中やトピックの休止指定があるタイル、共有開始時にポストが1件もないタイル、非対応の画面と起動時の単独列は個別表示にする。 |
| 拡大ビューアーと保存 | 画像と動画は共有画面の可視範囲で拡大する。画像、動画、動画の1コマの保存には従来の保存先選択と形式検査を使う。Escで閉じる。 |
| 操作 | 共有列には専用ヘッダーがあり、通知の既読はボタンで確定する。変更した検索条件は一時的で、再起動と障害時の個別表示に引き継ぐ。 |
| 投稿の操作 | 右クリックした列をメニューの操作元にする。幅360 CSS px以下の列では投稿者にポインターを置くとその列内に独自プロフィールカードを表示する。 |
| 列の操作 | 列ごとにヘッダーを非表示にできる。左境界のドラッグで左隣の列をリサイズする。先頭位置の履歴と投稿のキーボード選択は列ごとに保持する。 |
| 更新・通信 | 取得前に公式ルーターの対象経路を確認し、アカウント単位で直列化する。自動更新は先頭にいる可視列が対象で、ホバー中やダイアログ表示中は延期する。 |

## 検証条件

テストでは保存済みの公式SPAとローカル模擬サーバーを使う。
ホーム、検索2列、通知2列、リスト、ブックマークを表示し、検索条件を変更してから
検証用レンダラーを強制終了する。

再起動時は、全列の描画を保留したまま公式ルーターを動かす。保存した投稿が見つからない列だけ
追加ページを直列で取得し、全列をまとめて描画して投稿の位置を補正する。
復元中は仮想スクロールの画面外描画範囲を縮め、位置合わせ後に元の設定に戻す。

## Air版での実行方法

保存済みの公式SPAと、[ビルドしたAir.exe](../../../apps/lite/README.md)を使う。リポジトリのルートから実行する。各試験は一時プロファイルとローカルサーバーを使用する。

```powershell
$air = "apps/lite/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Air.exe"
node tests/spa/shared/app.mjs --air=$air --mixed --stacked
node tests/spa/shared/app.mjs --air=$air --duplicates --filters --deep
node tests/spa/shared/app.mjs --air=$air --restore-home=deep
node tests/spa/shared/app.mjs --air=$air --following
node tests/spa/shared/app.mjs --air=$air --broken
node tests/spa/shared/app.mjs --air=$air --individual-recovery
```

## 実行方法

依存関係と、対象画面のチャンクを含む `.test-spa` のスナップショットが必要。
本体の検証はリポジトリのルートで次を順番に実行する。
3列、列別フィルター、7列、コンポーネント検出失敗をそれぞれテストする。
`--filters` は2つのリストに同じ投稿を返し、設定の変更・解除、画像の実幅、ぼかし、地域照会と障害復帰を確認する。
広告・リポストは検証用の識別要素を投稿に追加してから取り除き、再判定を確認する。
一時プロファイルは `.test-spa/desktop-*` に作成する。
`interactions.mjs` は `.test-spa/interactions-*` にテスト用の画像と動画を保存する。
保存ダイアログとシステムのクリップボードをテスト用に置き換え、作成されたElectronメニューの項目を実行する。
プロフィールの応答とフォロー状態の変更は模擬サーバー内に限定する。
動画にはテストで生成した無音の短い映像を使う。
`features.mjs --layout` はリストを縦積みにして比率を変更し、上下の境界をドラッグする。ローカルのWebタイルを横に挟み、ページ内ボタンとアドレス欄を操作する。次に上下のリストの間にWebタイルを移してから削除し、元の配置に戻す。閲覧位置は各スクロール領域の中央から見た投稿上端の距離で比較する。`--inplace` はWebタイルと縦積みを残したまま引用動画の再生と模擬投稿を確認する。`app.mjs --stacked` は上下40%・60%で起動し、再起動時も各タイルの中央の投稿を確認する。

`app.mjs --duplicates --filters` は同じホームと同じリストを各2枚表示し、更新間隔とフィルターの共有、画像設定と閲覧位置の独立、初回・自動・手動更新の取得回数を確認する。`--deep` を加えると片方だけを5回末尾へ進め、取得カーソル、もう一方の先頭位置、自動更新後の閲覧投稿の座標を検査する。`features.mjs --duplicates --extra` はホーム、リスト、検索、ブックマーク、通知の複製と削除、下書き、ホームの種類変更、同じリストの同時ページ送りを検査する。

同じリスト2枚の障害復帰は `node tests/spa/shared/app.mjs --restore-lists=keep` で確認する。自動更新を止め、浅い側を先に並べて別々の投稿までスクロールした後、描画プロセスを強制終了する。`keep` は両方の投稿を残し、`shallow` と `deep` はそれぞれ浅い側か深い側の投稿だけを復帰時の応答から取り除く。復帰時間は強制終了の指示から位置合わせ完了を検出するまで。ログの `reads` は復帰中のリスト初回取得と各カーソルを示す。復帰直後と9.3秒後に、残った投稿は座標差1px以内、投稿が消えた列は先頭であることを確認する。

同じ「おすすめ」ホームを2枚使う場合は `node tests/spa/shared/app.mjs --restore-home=keep` を実行する。`shallow` と `deep` で削除する側を指定できる。先頭と末尾のカーソルを維持したまま、各ページ内の投稿を時系列と異なる順番にして再生する。復元時に対象投稿が見つからず、保存した前後2件ずつが取得済みの一覧で元の順序のまま連続していれば、その列だけ探索を止める。他の列の取得が終わってから再確認する。別のページに順位が変わった投稿と削除済み投稿を完全には区別できない。

`features.mjs --tiles` はリストの途中挿入、ホームの移動、挿入した列の削除、並べ替えを実行する。変更前の列と投稿欄が同じDOMか、閲覧投稿の位置が1px以内か、通信の種類と順序が想定どおりかを検査する。`--extra` は検索・ブックマーク・通知の追加と削除、`--shrink` は1列までの削除と再追加、`--home` は模擬送信後のホーム削除・再追加と移動したリストの更新を確認する。

`--switch` はホームとリスト2列で設定を変更し、列とエディターの同一性、閲覧投稿の位置、追加通信を確認する。`--deep` はスクロール量を増やす。`--retry` は代替テキスト設定の初回取得を失敗させ、投稿欄の初回表示で公式側が再試行することを確認する。

`features.mjs` はフォロー中ホームで下書きを入力し、リストにある引用先の詳細画面で動画を再生する。
閉じた後に模擬投稿を送信し、ナビゲーションのホームリンクを操作する。投稿と動画の応答はすべてローカルで返す。
`--legacy` で個別表示に切り替える。`app.mjs --following` では設定を維持して障害から復帰するかを確認する。

```sh
npm run build
node tests/spa/shared/app.mjs
node tests/spa/shared/app.mjs --filters
node tests/spa/shared/app.mjs --following
node tests/spa/shared/features.mjs
node tests/spa/shared/features.mjs --legacy
node tests/spa/shared/features.mjs --layout
node tests/spa/shared/features.mjs --layout --deep --inplace
node tests/spa/shared/app.mjs --stacked --following
node tests/spa/shared/app.mjs --stacked --mixed
node tests/spa/shared/app.mjs --duplicates --filters --deep
node tests/spa/shared/features.mjs --duplicates --extra
node tests/spa/shared/features.mjs --tiles --home
node tests/spa/shared/features.mjs --tiles --deep --extra --shrink
node tests/spa/shared/features.mjs --switch
node tests/spa/shared/features.mjs --switch --deep
node tests/spa/shared/features.mjs --switch --retry
node tests/spa/shared/interactions.mjs
node tests/spa/shared/app.mjs --mixed
node tests/spa/shared/app.mjs --broken
```

描画コード単体の計測では、次のコマンドを使う。最初の `native` で公式の画面遷移時の取得順を記録する。

```sh
node tests/spa/shared/run.mjs native
node tests/spa/shared/run.mjs partial
node tests/spa/shared/run.mjs clear
node tests/spa/shared/run.mjs deep
node tests/spa/shared/run.mjs clear-arrival
node tests/spa/shared/run.mjs deep-clear-arrival
node tests/spa/shared/run.mjs blend-deep
node tests/spa/shared/run.mjs blend-deep-clear-arrival
node tests/spa/shared/report.cjs partial clear deep clear-arrival deep-clear-arrival blend-deep blend-deep-clear-arrival
```

`partial` は＠ポストのみ既読、`clear` は全既読、`arrival` は停止中の新着を表す。
`deep` では深くスクロールし、`blend` では通常位置の列も残す。
画面遷移、同時取得数、検索条件、通知の既読と未読件数、復帰直後と5.5秒後の閲覧位置を検証する。

`.test-spa/shared/results.json` に結果を保存する。
`ms` は障害発生から復元完了までのミリ秒、`peak` はその間のElectronプロセス群の
ワーキングセット合計の最大値（MiB、100ミリ秒間隔）。
`requests` はタイムライン取得回数、`apiTotal` は静的ファイルを除く記録対象のAPI通信回数。
同じ条件の再実行でログを上書きする。
