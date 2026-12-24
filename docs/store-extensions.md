# Web タイルの拡張機能テスト

`npm run test:extensions` は Chrome ウェブストアから各拡張の配布物を取得し、署名と ID を検証します。一時プロファイルの Web タイルで 1 種ずつ有効にし、実行したバージョンを出力します。外部通信が発生します。Google 翻訳には固定の例文「Das ist ein Apfel.」を送ります。X や外部サービスへのログインは不要です。

ストアの利用者数を人気の目安にして、タブ管理を除き、異なる操作を試せる拡張を選びました。人数は選定時の概数です。各行の確認範囲に限り、拡張全体の互換性は保証しません。

| 拡張機能 | 利用者 | [実物テスト](../tests/store-extensions.mjs)の確認範囲 |
| --- | ---: | --- |
| [Google Translate](https://chromewebstore.google.com/detail/aapbdbdomjkkjkaonfhkkikfgjllcleb) | 3,900万 | ドイツ語の例文を入力して訳文を確認 |
| [uBlock Origin Lite](https://chromewebstore.google.com/detail/ddkjiahejlhfcafbddmgiahcphecmpfh) | 2,300万 | 同じサーバーで広告用のパスだけを遮断 |
| [GoFullPage](https://chromewebstore.google.com/detail/fdpohaocaechififmbbbbbknoalclacl) | 1,100万 | 全体撮影とプレビュー、保存した PNG の末尾にある赤い帯 |
| [Dark Reader](https://chromewebstore.google.com/detail/eimadpbcbfnmbkopoojfekhnkhdbieeh) | 700万 | 白い背景の変更とポップアップの対象サイト |
| [React Developer Tools](https://chromewebstore.google.com/detail/fmkadmapgofadopljbjfkapdkoienihi) | 500万 | 開発版 React を使うページの判定 |
| [Video Speed Controller](https://chromewebstore.google.com/detail/nffaoalbilbmmfgbnbgppjihopabppdk) | 300万 | ポップアップで再生速度を 1.5 倍に変更 |
| [Image Downloader](https://chromewebstore.google.com/detail/cnpniohnfphhjihaiiggeabnkjhpaldj) | 200万 | 画像一覧と保存操作、出力した PNG の寸法と青い画素 |
| [Privacy Badger](https://chromewebstore.google.com/detail/pkehgijcmpdhfbdbbnkijodmdjhbjlgp) | 100万 | ページで GPC と DNT の信号を確認 |
| [Stylus](https://chromewebstore.google.com/detail/clngdbkpkpeebahjckkjfobafhncgmne) | 100万 | 対象ドメインのスタイル作成リンクを表示 |
| [Vimium](https://chromewebstore.google.com/detail/dbepggeogbaibhgnhhndojpepiihcmeb) | 50万 | `j` キーでページをスクロール |

## 既知の制約

- 画像保存のテストでは OS のダウンロード先を一時フォルダーに切り替え、フォルダー選択と保存ダイアログの応答を模擬します。保存ボタンを押し、既定と指定先での連番保存、毎回確認、キャンセルを検証します。
- GoFullPage は最大幅 16,384、高さ 32,768、面積 3,200 万画素の範囲でページを撮影します。スクロール時に初めて読み込む内容、PDF 出力、編集機能は検証対象外です。
- Image Downloader は最上位の文書にある HTTP / HTTPS の `img` 要素を最大 2,000 件列挙します。保存できるのはページ側から画素を読み取れる画像に限ります。別オリジンの読み取り制限は維持します。
- どちらもストアから追加した拡張が対象です。ユーザー操作のないダウンロード、任意のサイトへのスクリプト注入、拡張による保存先の指定は許可しません。Google 翻訳も選択テキストの取得には制約があります。
- [Electron が提供する拡張 API](https://www.electronjs.org/docs/latest/api/extensions) には制限があります。補完したナビゲーションとフォーカスのイベントは登録だけを受け付けます。フレーム一覧は、拡張から URL が見える最上位フレームに限ります。

ネット接続なしで再現する場合は、ビルド後に `node tests/web-tile.mjs` を実行します。テスト用の拡張で、ポップアップとワーカーが選んだタイルの一致、タイルごとのポップアップ変更、撮影範囲と権限を検証します。

## Lite の対応範囲

Air は「設定 → 拡張機能」で Manifest V3 の追加、更新、削除、アカウントごとの切り替えに対応します。Web タイルでは既定のポップアップとオプションを同じ閲覧プロファイルで開きます。ポップアップとワーカーは、ポップアップを開いたタイルを対象にします。

`node tests/lite/accounts.mjs $lite --addons` は一時プロファイルで 2 アカウントを作り、設定画面とコンテンツスクリプトの動作を再起動の前後で確認します。`node tests/lite/web.mjs $lite` はツールバーからポップアップを開き、赤と青のページで対象タイル、撮影、スクリプト実行の範囲を確認します。`node tests/lite/web.mjs $lite --web-store` は Chrome ウェブストアから GoFullPage と Image Downloader を取得し、ローカルのページで撮影と保存を確認します。外部通信が発生します。

WebView2 はすべてのタイルをアクティブなタブとして報告し、`activeTab` 権限を付与する API もありません。Air は管理用のコピーに補助コードを加え、次の動作を Air 本体で補います。WebView2 159.0.4402.78 では `extensions.compatible` は **true** です。

- 撮影とスクリプト実行は、`activeTab` を宣言した拡張機能のポップアップを開いている間、そのタイルに限ります。別のページに移動すると使えません。拡張機能の権限は増やしません。
- スクリプトは最上位フレームで動きます。隔離された実行環境で使える拡張 API は `chrome.runtime` のメッセージ送受信、`getURL`、`id` です。`insertCSS` は補いません。
- WebView2 は追加の権限を求める画面を表示できないため、任意の権限の要求は拒否として扱います。`downloads` だけは、拡張機能自身が作ったファイルを Air の保存先と確認の設定で保存できます。拡張機能が指定するサブフォルダーと `saveAs` は使いません。
- 以前の Air で追加した拡張機能は、次に読み込むときに保存データを残したまま補助コードを加えます。

独立した Web タイルで遮断機能を持つ拡張が 1 件だけ有効な場合、利用者の許可があれば `ERR_BLOCKED_BY_CLIENT` の件数をタイルごとに表示します。件数はブラウザーの報告に基づく推定です。複数の拡張が遮断できる場合は表示しません。Linguist の翻訳メニューは、拡張機能自身が同じ URL のタブを 1 つだけ特定でき、翻訳状態を返した場合に表示します。これらの[動作試験](../apps/lite/VerifyAddonSettings.cs)には、ローカルの遮断ルールと、翻訳状態を模擬するコンテンツスクリプトを使いました。

[配布物の試験](../tests/lite/ExtensionPackageTests.cs)では合成データで Chrome ウェブストアの署名と ID の照合、改変の拒否、GitHub の配布候補の選択、展開先の制限を確認します。GitHub 版ではストア署名を確認できません。配布元と要求権限を確認してから追加してください。

| 試験 | 実測結果 |
| --- | --- |
| EXT-01 | 既定値と個別変更は[単体試験](../tests/lite/ExtensionTests.cs)、有効なアカウントだけでのスクリプト実行、再起動、削除後の状態は[実画面試験](../apps/lite/VerifyAddonSettings.cs)で確認。 |
| EXT-02 | 削除を取り消すとファイルと有効状態を維持し、承認すると拡張機能と管理用コピーを削除。試験では確認への応答を代替。 |
| EXT-03 | 赤 → 青 → 赤でポップアップとワーカーが同じタイルを識別。赤だけに指定したポップアップは再選択時も維持し、青は既定のまま。`activeTab` を宣言した拡張は開いたタイルの色だけを撮影し、宣言しない拡張は撮影もスクリプト実行も不可。 |
| EXT-04 | GoFullPage 8.13 で縦 4,000 px のページを撮影し、末尾の帯を含む PNG を保存。Image Downloader 4.5.12 で 128 × 128 px の青い画像を保存。同名ファイルを残した連番、指定した保存先、毎回確認でのキャンセルと保存を確認。Image Downloader はスクリプトによるクリックでは保存せず、GoFullPage は実際の操作の直後でなければ確認画面を出す（後者の確認画面は未試験）。GoFullPage の PDF 出力、編集、履歴は未確認。 |

冒頭の表の残り 8 件は、Lite で実物の動作を確認していません。

| 拡張 | Lite で未確認の操作 |
| --- | --- |
| Dark Reader | 背景とポップアップの対象サイトの一致 |
| Video Speed Controller | 選択中の動画だけを 1.5 倍に変更 |
| Stylus | 対象ドメインへのスタイル作成リンク |
| Google Translate | ポップアップでの例文翻訳 |
| React Developer Tools | 開発版 React の検出 |
| uBlock Origin Lite | 広告パスだけの遮断 |
| Privacy Badger | GPC と DNT |
| Vimium | j キーによるスクロール |
