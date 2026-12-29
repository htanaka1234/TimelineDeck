# Windows で公式 SPA の互換性を監視する

専用の Windows アカウントで運用する。Node.js 24、PowerShell 7.3 以降、Chrome、WebView2、.NET 10 SDK と Windows のビルド環境を用意する。表示中のウィンドウが覆われると自動更新が止まるので、テスト中はデスクトップをロックしない。

## 準備

リポジトリのルートで実行する。監視用のチェックアウトを固定し、対象コミットを変えたら両アプリを再ビルドする。

```powershell
npm ci
npm run build
node apps/lite/build.mjs
dotnet build apps/lite/Lite.csproj -c Debug -p:WindowsAppSDKSelfContained=true -o out/air-check/test
node tests/spa/capture.mjs --login
```

専用の Chrome で X にログインする。認証情報は専用プロファイルに残る。普段の Chrome は使わない。監視ではホーム、指定リスト、検索、通知、ブックマークを開く。通知が既読になる可能性があるので試験用のアカウントを使う。

読めるリストの URL 末尾の数字をユーザー環境変数 `SPA_WATCH_LIST_ID` に登録し、再ログオンする。未指定なら観測不足として停止する。

## 基準版と日次実行

```powershell
pwsh -File scripts/spa-watch.ps1 -Initialize
pwsh -File scripts/spa-watch.ps1
```

初回は両アプリで全項目が通った場合だけ基準版を保存する。2回目に変化がなければ `unchanged` で終了する。既存の基準版を `-Initialize` で上書きできない。新旧の版は同じビルドで比較する。

手動で結果を確認してから、次のコマンドで毎日10時のタスクを登録する。ログオン中だけ実行する。予定時刻を逃した場合は利用可能になったときに開始する。

```powershell
pwsh -File scripts/spa-watch.ps1 -Register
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
