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

L10 では通常の Web タイルを利用できます。ブラウザー拡張の UI は非公開です。通常起動時に拡張を有効にする設定も提供しません。WebView2 の [EXT-01〜04](specs/README.md#拡張機能と配布版) は未実装のままです。

[ローカル試験](../tests/lite/web.mjs)は `node tests/lite/web.mjs $lite` で実行します。使い捨てのプロファイルで赤と青のページを表示し、[Manifest V3 の試験用拡張](../apps/lite/VerifyExtensions.cs)を読み込みます。対象をフォーカスしてから同じプロファイルの別の WebView2 でポップアップ文書を直接開きます。ツールバーの拡張ボタンを押す操作とは異なります。試験の正常終了は検査が完了したことを示します。対応の判定は出力の `extensions.compatible` で確認できます。

WebView2 159.0.4402.72、Native AOT 版での判定は **false** でした。

| 試験 | 実測結果 |
| --- | --- |
| EXT-01 | [設定の単体試験](../tests/lite/ExtensionTests.cs)で A・B・C の既定値、個別変更、A 削除後の再読み込みを確認。WebView2 の試験用プロファイルで無効化と再有効化を確認。実アカウントの設定 UI は未提供。 |
| EXT-02 | 削除取消後もファイルと有効状態が残ることを単体で確認。実窓でも取消後、拡張一覧に有効な状態で残った。削除確認 UI は未提供。 |
| EXT-03 | 赤 → 青 → 赤でワーカーは元の赤の ID に戻り、ポップアップは毎回別の ID を返した。赤だけに指定したポップアップは再選択時に既定値に戻った。`activeTab` を宣言しても撮影は権限不足。権限のない拡張も撮影不可。全サイト権限の付与やホスト側の代理撮影は行っていない。 |
| EXT-04 | GoFullPage の全体撮影と Image Downloader の画像選択・保存は未提供。対象タイルを特定できないため実物の保存試験には進んでいない。 |

冒頭のストア版 10 件は Lite でインストールしていません。次の区分は既存の試験手順に照らした提供判断です。各製品の実物の動作は未確認です。

| 拡張 | Lite で未確認の操作 |
| --- | --- |
| GoFullPage | 4,000 px の全体撮影と PNG の末尾 |
| Image Downloader | 青い画像の選択、保存先、連番、取消 |
| Dark Reader | 背景とポップアップの対象サイトの一致 |
| Video Speed Controller | 選択中の動画だけを 1.5 倍に変更 |
| Stylus | 対象ドメインへのスタイル作成リンク |
| Google Translate | ポップアップでの例文翻訳 |
| React Developer Tools | 開発版 React の検出 |
| uBlock Origin Lite | 広告パスだけの遮断 |
| Privacy Badger | GPC と DNT |
| Vimium | j キーによるスクロール |

拡張の対応を再開する場合は、対象タイルの一致と権限を先に検証します。ポップアップを使わない拡張についても、アカウントごとの適用と削除の画面が必要です。
