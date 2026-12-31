import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

test('shared and individual pages recognize the same new post notices', async () => {
  const [shared, single] = await Promise.all(
    ['apps/electron/shared/mixed-ui.js', 'packages/guest/src/guest.ts'].map(async (file) => {
      const text = await readFile(new URL('../' + file, import.meta.url), 'utf8')
      return text.match(/const noticeText =\s*(\/.+\/)i/)?.[1]
    }),
  )
  assert.ok(shared)
  assert.equal(shared, single)
  const notice = new RegExp(shared.slice(1, -1), 'i')
  for (const text of ['35件のポストを表示', '新しいポストを表示', '1,200件のポスト', 'Show3posts', 'Shownewposts'])
    assert.match(text, notice)
  for (const text of ['投稿する', 'Showmore', '返信']) assert.doesNotMatch(text, notice)
})
