# 共有SPAの7列復帰テスト

保存済みの公式SPAとローカル模擬サーバーを使うElectron用の試作。製品版からは起動しない。
ホーム、検索2列、通知2列、リスト、ブックマークを表示し、検索条件を変更してから
検証用レンダラーを強制終了する。

再起動時は、全列の描画を保留したまま公式ルーターを動かす。保存した投稿が見つからない列だけ
追加ページを直列で取得し、全列をまとめて描画して投稿の位置を補正する。
復元中は仮想スクロールの画面外描画範囲を縮め、位置合わせ後に元の設定に戻す。

## 実行方法

依存関係と、対象画面のチャンクを含む `.test-spa` のスナップショットが必要。
リポジトリのルートから順番に実行する。最初の `native` で公式の画面遷移時の取得順を記録する。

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
