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

Air は「設定 → 拡張機能」で Manifest V3 の追加、更新、削除、アカウントごとの切り替えに対応します。Web タイルでは既定のポップアップとオプションを同じ閲覧プロファイルで開きます。対象タブの選択と撮影には以下の制約があります。

`node tests/lite/accounts.mjs $lite --addons` は一時プロファイルで 2 アカウントを作り、設定画面とコンテンツスクリプトの動作を再起動の前後で確認します。`node tests/lite/web.mjs $lite` はツールバーからポップアップを開き、別途、赤と青のページを使って `activeTab` の互換性を測ります。試験完了と互換性の判定は別です。

WebView2 159.0.4402.78 では `extensions.compatible` は **false** です。

独立した Web タイルで遮断機能を持つ拡張が 1 件だけ有効な場合、利用者の許可があれば `ERR_BLOCKED_BY_CLIENT` の件数をタイルごとに表示します。件数はブラウザーの報告に基づく推定です。複数の拡張が遮断できる場合は表示しません。Linguist の翻訳メニューは、拡張機能自身が同じ URL のタブを 1 つだけ特定でき、翻訳状態を返した場合に表示します。これらの[動作試験](../apps/lite/VerifyAddonSettings.cs)には、ローカルの遮断ルールと、翻訳状態を模擬するコンテンツスクリプトを使いました。

[配布物の試験](../tests/lite/ExtensionPackageTests.cs)では合成データで Chrome ウェブストアの署名と ID の照合、改変の拒否、GitHub の配布候補の選択、展開先の制限を確認します。GitHub 版ではストア署名を確認できません。配布元と要求権限を確認してから追加してください。

| 試験 | 実測結果 |
| --- | --- |
| EXT-01 | 既定値と個別変更は[単体試験](../tests/lite/ExtensionTests.cs)、有効なアカウントだけでのスクリプト実行、再起動、削除後の状態は[実画面試験](../apps/lite/VerifyAddonSettings.cs)で確認。 |
| EXT-02 | 削除を取り消すとファイルと有効状態を維持し、承認すると拡張機能と管理用コピーを削除。試験では確認への応答を代替。 |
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
