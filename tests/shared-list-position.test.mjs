import assert from 'node:assert/strict'
import test from 'node:test'
import { closedGap, passedListPost } from '../apps/electron/shared/position.cjs'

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
