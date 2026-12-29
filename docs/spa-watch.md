# Windows で公式 SPA の互換性を監視する

専用の Windows アカウントで運用する。Node.js 24、PowerShell 7.3 以降、Chrome、WebView2、.NET 10 SDK と Windows のビルド環境を用意する。表示中のウィンドウが覆われると自動更新が止まるので、テスト中はデスクトップをロックしない。

## 準備

GitHub の main を追う場合は、開発用の作業ツリーから次のように監視専用の作業ツリーを作る。以降のコマンドはその中で実行する。

```powershell
git fetch origin main
git worktree add --detach .test-spa-watch origin/main
Set-Location .test-spa-watch
```

```powershell
npm ci
npm run build
node apps/lite/build.mjs
dotnet build apps/lite/Lite.csproj -c Debug -p:WindowsAppSDKSelfContained=true -o out/air-check/test
node tests/spa/capture.mjs --login
```

専用の Chrome で X にログインする。認証情報は専用プロファイルに残る。普段の Chrome は使わない。監視ではホーム、指定リスト、検索、通知、ブックマークを開く。通知が既読になる可能性があるので試験用のアカウントを使う。

ログイン用のウィンドウで認証できない場合は、次のコマンドで通常の Chrome を専用プロファイルで開く。

```powershell
& "$env:ProgramFiles\Google\Chrome\Application\chrome.exe" "--user-data-dir=$env:LOCALAPPDATA\TimelineDeck\spa-watch\chrome-manual" --new-window https://x.com/i/flow/login
```

ホームが表示されたら専用ウィンドウを閉じ、`node tests/spa/capture.mjs --link` を実行する。認証を確認できた場合だけ、以降の監視でこのプロファイルを使う。

閲覧可能なリストの URL 末尾の数字を `%LOCALAPPDATA%\TimelineDeck\spa-watch\list-id` に保存する。環境変数 `SPA_WATCH_LIST_ID` を指定するとそちらを優先する。どちらも未指定なら観測不足として停止する。

Windows 版 Codex からログインした場合、Windows が専用フォルダーを `%LOCALAPPDATA%\Packages\OpenAI.Codex_2p2nqsd0c76g0\LocalCache\Local\TimelineDeck\spa-watch` に保存することがある。通常の保存先に `manual-linked` がなく、こちらにある場合は、タスクもこちらのプロファイルとリスト設定を使う。

## 基準版と日次実行

```powershell
pwsh -File scripts/spa-watch.ps1 -FollowMain -Initialize
pwsh -File scripts/spa-watch.ps1 -FollowMain
```

`-FollowMain` は実行開始時に GitHub から main を取得し、そのコミットで両アプリをビルドする。同じコミットのビルドは再利用する。取得やビルドの失敗、監視用の作業ツリーの変更、履歴の分岐を検出した場合は処理を止める。開発用の main と未コミットの変更には触れない。

初回は両アプリで全項目が通った場合だけ基準版を保存する。X に変化がなくても main が進めば全項目を再検証する。両方が同じなら `unchanged` で終了する。結果の `revision` が対象コミット。新旧の SPA は同じビルドで比較する。固定したビルドを試す場合は `-FollowMain` を外す。

手動で結果を確認してから、次のコマンドで毎日10時のタスクを登録する。ログオン中だけ実行する。予定時刻を逃した場合は利用可能になったときに開始する。

```powershell
pwsh -File scripts/spa-watch.ps1 -Register -FollowMain
Start-ScheduledTask -TaskName 'TimelineDeck SPA watch'
```

停止するには `Disable-ScheduledTask -TaskName 'TimelineDeck SPA watch'` を実行する。実行中はローカルのポート48753で重複起動を防ぐ。

## 結果の読み方

`.test-spa/watch/latest.json` に直近の結果、同じ場所に日時別の記録を残す。終了コードは成功が0、調査が必要な場合は1、重複起動や結果の保存失敗は2。再認証が必要なら専用のログイン手順を繰り返す。基準版の失敗や観測不足では基準を進めない。失敗した候補は次回も比較する。

手動で保存版を再生する場合は次を使う。`--omit=SearchTimeline` を加えると検索の応答だけを欠く場合を試せる。

```powershell
node tests/spa/verify.mjs --snapshot=.test-spa --electron=. --air=out/air-check/test/Air.exe
```

公式ファイルと監視データはローカルに保持する。Git に追加したり、ログをそのまま外部に送ったりしない。保存版の削除は自動化していない。長期運用ではディスク使用量を確認する。

## 応答の変更と自動修正

監視は既知の操作名、変数と応答のうち許可したキーの型、画面上の属性を比較する。任意の新しいフィールドの追加まで検出できるわけではない。観測した構造を `<key>.observation.json`、再生規則を `<key>.contract.json` に保存する。手動再生時は対応する `--contract=<ファイル>` を指定する。カーソルやタイムラインの位置を一意に変換できない場合は `unknown-contract` として確認を求める。

自動編集は初期設定で無効。先に手動で新旧の結果を確認する。`-Repair` を付けると、失敗したタイルを通常の Chrome でも再生し、投稿を囲む要素の `data-testid` の改名を1件だけ特定できた場合に限って修正を試す。日次で利用する場合は登録時にも `-Repair` を指定する。登録済みのタスクは上書きしない。

Codex CLI の認証が必要。実行すると選択肢に含まれるソース行、失敗した操作、属性名の差分を Codex に渡す。送信を許可できる環境でだけ有効にする。モデルには変更候補の番号を選ばせ、検証処理が旧セレクターも使える変更だけを適用する。未知の操作、新たな画面構成、一般的なロジックの変更は手動確認になる。

作業ツリーがクリーンな状態で、現在の HEAD から `.test-fix-*` を作る。新旧の再現結果、計測値、修正の候補は `.test-spa/watch/repairs/` に残す。同じコミットと観測結果の組では重複起動しない。最大2回試し、検証に通ると `review-ready` になる。修正を確認するには `latest.json` の `tree` に移動し、`git diff` と実画面を確認する。自動コミット、公開、マージは行わない。統合後に両アプリを再ビルドし、監視を再実行して基準を進める。
