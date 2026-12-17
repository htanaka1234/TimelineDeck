import assert from 'node:assert/strict'
import test from 'node:test'
import { parseGuestSignal } from '@timelinedeck/core/guest-signals'

test('a page message becomes a typed signal only when its value has the expected shape', () => {
  assert.deepEqual(parseGuestSignal('rendered', '1'), { type: 'rendered', value: true })
  assert.deepEqual(parseGuestSignal('incremental-dom', 'notice'), {
    type: 'incremental',
    cover: 'dom',
    value: 'notice',
  })
  assert.deepEqual(parseGuestSignal('incremental', 'capture'), {
    type: 'incremental',
    cover: 'image',
    value: 'capture',
  })
  assert.deepEqual(parseGuestSignal('notifications-increased', '3'), { type: 'notifications-increased', value: 3 })
  assert.deepEqual(parseGuestSignal('heads', '[{"id":"1","y":20}]'), {
    type: 'heads',
    value: [{ id: '1', y: 20 }],
  })
  assert.deepEqual(parseGuestSignal('editing', 'other'), { type: 'editing', value: undefined })
  assert.deepEqual(parseGuestSignal('resize-column', 'move:-40'), { type: 'resize-column', value: 'move:-40' })
  assert.deepEqual(parseGuestSignal('drop', 'https://x.com/home'), { type: 'drop', value: 'https://x.com/home' })
  assert.deepEqual(parseGuestSignal('post-menu', { post: 'https://x.com/a/status/1' }), {
    type: 'post-menu',
    value: { post: 'https://x.com/a/status/1' },
  })
})

test('a forged or malformed page message is dropped', () => {
  for (const [type, value] of [
    ['unknown', '1'],
    ['incremental', 'reload'],
    ['notifications-increased', '0'],
    ['notifications-increased', '1.5'],
    ['heads', '[{"id":"1","y":"top"}]'],
    ['heads', JSON.stringify(Array.from({ length: 5 }, (_, i) => ({ id: String(i), y: i })))],
    ['heads', '{'],
    ['region-requests', '{'],
    ['resize-column', 'move:abc'],
    ['head-buttons', 'x'],
    ['identity', 'not a handle'],
    ['avatar', 'name data:text/html,hi'],
    ['listName', ''],
    ['external', 'https://x.com/home'],
    ['prior', 'https://evil.example/'],
    ['drop', 'javascript:alert(1)'],
    ['key', 'x'.repeat(8193)],
    ['key', { key: 'top' }],
    ['post-menu', 'text'],
  ])
    assert.equal(parseGuestSignal(type, value), undefined, type + ' ' + String(value).slice(0, 40))
})
