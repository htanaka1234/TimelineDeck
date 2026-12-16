# 回帰を防ぐための確認

| 守る動作 | 自動で確認する場所 |
| --- | --- |
| macOS では Dock や内部描画用のウィンドウを除外し、手前の別デッキや他アプリの不透明なウィンドウを遮蔽として扱う。 | `npm test` の Mac ビルドで `packages/platform/native/mac-occlusion.h` の静的検査を実行。`npm run test:mac:occlusion` で実ウィンドウの扱いと左右の取得を確認。 |
