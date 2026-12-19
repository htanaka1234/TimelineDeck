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
