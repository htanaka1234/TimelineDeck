# 回帰を防ぐための確認

| 守る動作 | 自動で確認する場所 |
| --- | --- |
| macOS では Dock や内部描画用のウィンドウを除外し、手前の別デッキや他アプリの不透明なウィンドウを遮蔽として扱う。 | `npm test` の Mac ビルドで `packages/platform/native/mac-occlusion.h` の静的検査を実行。`npm run test:mac:occlusion` で実ウィンドウの扱いと左右の取得を確認。 |
| 画面の初期化が終わってから操作し、拡大後のタイル幅は描画とネイティブ表示が一致してから比較する。 | `tests/windows.mjs` の `paintHiddenWindow` が初期画面を待機。`tests/scaling.mjs` が選択変更の前後で各列の幅を検証。 |
| テストで新しく表示したリンクやボタンをクリックするときは、その要素が入力を受け取れるまで待つ。サイドバーの操作は対象のタイルを特定してから行う。 | `tests/windows.mjs` の `clickGuest` が描画後にクリック位置の要素を確認。`tests/settings.mjs` は保存順と表示順の一致を待ち、タイル ID で操作する。 |
| 表示文言が変わっても、更新失敗時のエラー番号、設定の引き継ぎ、取得制限の解除までの残り時間を検証する。 | Windows CI の Air ジョブで `--manual-retry` と `--verify --recovery` が 503 と 404 を確認。`tests/lite/storage.mjs` はボタンを ID で操作して復元結果を検証。`tests/incremental.mjs` は検索タイル2枚の表示と読み上げ用の値を応答ヘッダーの解除時刻と照合。 |
| Chromium が非表示と判定したままでも、画面に一部が戻ったタイルは自動更新を再開する。 | `npm test` の `tests/guest-refresh.test.mjs` でタイマー停止中の更新可否を検証。`npm run test:mac:occlusion` で実際の取得再開を確認。 |
| Windows の非表示テストは実機の画面電源に依存させず、画面オフで取得を止め、オンで再開する動作を確認する。 | `watchVisibility` は通常起動時だけ電源通知を購読。`tests/views.mjs` がテスト窓に `WM_POWERBROADCAST` を送って取得結果を検証。 |
| 通知の初回表示で既読になる場合と、未読数が増えて再取得する場合を分ける。 | `tests/topics.mjs` で行の追加前に未読数を確認し、表示後に既読処理が1回だけ走ることと、別の画面で未読増加時の取得回数を検証。 |
| 別の窓に覆われて休止したタイルは、窓が離れた後に Chromium がページを非表示のままにしても、再び描画する。 | `npm run test:freeze` で、復帰後も非表示のページを表示し直すことを確認。実際の窓での遮蔽は対象外。 |
| Air の配布 ZIP にビルド対象のスクリプトをすべて含める。更新時も、必要なスクリプトが欠けているか空なら適用しない。 | `apps/lite/scripts.json` をビルドと配布で共有し、更新の検査用に本体にも埋め込む。Windows CI で `scripts/lite/package.ps1` が実際の ZIP を、`tests/lite/UpdateTests.cs` が各ファイルの欠落と空ファイルを検査。 |
| Air はプロフィール取得を含む通信監視で応答の本文をページのプロセスに溜めない。 | `apps/lite/NetworkWait.cs` の `WatchNetwork` に集約。`npm test` の `tests/lite-network.test.mjs` が `WebResourceResponseReceived` の購読、`Network.enable` の重複、保持量の設定漏れを検出。実測は `node tests/spa/run.mjs --air=<Air.exe> --soak=17` でレンダラーの `partition_alloc/partitions/buffer` を比較。 |
| Windows の Electron では、サイドバーから左端のウィンドウ枠を通って外へ出ると DOM の leave が届かず `:hover` も残ることがある。サイドバーを隠す判断は `watchCaption` が送るカーソル位置に従う。 | `tests/desktop.mjs` で同じ通知を送り、`:hover` が残っていても隠れること、戻ると再び開くこと、位置の確認より速く通り過ぎても隠れることを検証。実カーソルでの動作は自動テストの対象外。 |
| Windows の Electron 版では、2 つ目以降に開いたデッキのタイトルバーも、最大化や全画面表示をしていない間は透明にする。デッキは描画プロセスを共有するため、ウィンドウの作成後、読み込み前に背景色を設定し直す。 | `tests/multiwindow.mjs` の `clearTitle` が、開いた直後と再起動後に各デッキの余白の透明度を確認。 |
| 設定などのウィンドウは、中身が表示された直後の Esc でも閉じる。キー入力の登録は、表示後に実行される `useEffect` ではなく `useLayoutEffect` で行う。 | `tests/settings.mjs` で、タイル設定の中身が現れた瞬間に Esc を送り、閉じることを確認。 |
| 共有画面では、公式の画面の代わりに描画する土台の要素を X に渡す。引用先の詳細を閉じた後も渡し直す。渡さないと X が毎フレーム待ち続け、待ち処理が更新のたびに増える。 | `tests/shared-empty.mjs` で、共有画面の表示中、詳細の表示中、閉じた後のいずれも待ち処理が始まらないことを確認。 |
| 各タイルの 1 秒ごとの確認は時計の秒の変わり目に揃える。ずれるとデッキの画面が 1 秒に何度も描き直される。 | `tests/shared-renderer.mjs` で、別々に読み込んだタイルとアカウントの通知時刻が揃うことを確認。 |
