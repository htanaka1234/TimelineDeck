import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { closedGap, passedListPost, track } from '../apps/electron/shared/position.cjs'

test('idle feeds skip IPC but a scroll during a pending capture still updates the anchor', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const ipc = new EventEmitter()
  const reads = []
  const stop = await track(
    { ipc, isDestroyed: () => false },
    () => new Promise((resolve) => reads.push(resolve)),
    2,
    true,
  )
  reads[0]([0, 0])
  await Promise.resolve()
  t.mock.timers.tick(3000)
  assert.equal(reads.length, 1)
  ipc.emit('shared-scroll')
  ipc.emit('shared-scroll')
  reads[1]([0, 0])
  await Promise.resolve()
  reads[2]([{ scroll: 900 }, { scroll: 730 }])
  await Promise.resolve()
  t.mock.timers.tick(1000)
  reads[3]([0, { scroll: 735 }])
  await Promise.resolve()
  ipc.emit('shared-scroll')
  reads[4]([0, null])
  await Promise.resolve()
  assert.deepEqual(stop(), [{ scroll: 0 }, { scroll: 735 }])
  assert.equal(ipc.listenerCount('shared-scroll'), 0)
})

const tweet = (ms, sequence = 0) => 'tweet-' + (((500000000000n + BigInt(ms)) << 22n) | BigInt(sequence))
const path = '/i/lists/1000'
const between = [tweet(9), tweet(7), tweet(3), tweet(1)]

test('ranked feeds require both pairs in order and a missing anchor', () => {
  const around = [tweet(1), tweet(9), tweet(3), tweet(7)]
  const key = tweet(5)
  const pos = { items: [{ key }], around }
  assert(closedGap(pos, [tweet(12), ...around, tweet(10)]))
  for (const ids of [
    around.slice(0, 3),
    around.slice(1),
    [...around, key],
    [key, ...around],
    [around[0], around[1], tweet(4), around[2], around[3]],
    [around[0], around[2], around[1], around[3]],
    [...around, around[2]],
  ])
    assert.equal(closedGap(pos, ids), false)
  assert.equal(closedGap({ items: pos.items }, around), false)
})

test('only an interior gap in a chronological list ends the search early', () => {
  assert.equal(passedListPost(path, tweet(5), between), true)
  for (const route of ['/home', '/notifications', '/search?q=test', '/i/history'])
    assert.equal(passedListPost(route, tweet(5), between), false)
  for (const key of [tweet(0), tweet(10), tweet(7), tweet(7, 1), 'tweet-unknown'])
    assert.equal(passedListPost(path, key, between), false)
})

test('incomplete pages, unrelated entries and reordered posts do not imply deletion', () => {
  for (const ids of [
    [],
    between.slice(0, 3),
    [tweet(8), tweet(9), ...between.slice(1)],
    ['notification-123', ...between],
    [tweet(9), tweet(8), tweet(5, 1), tweet(4), tweet(2)],
  ])
    assert.equal(passedListPost(path, tweet(5), ids), false)
})
