import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as turn } from 'node:timers/promises'
import { SerialReads } from '../apps/electron/src/shared-traffic.ts'

test('a request aborted before its turn does not block later timeline reads', async () => {
  const reads = new SerialReads()
  const started = []
  const add = (id) =>
    reads.enqueue(
      { id, url: 'https://x.com/i/api/graphql/x/HomeTimeline' },
      async () => {
        started.push(id)
        return true
      },
      () => {},
    )
  for (const id of [1, 2, 3]) add(id)
  await turn()
  assert.deepEqual(started, [1])
  reads.finish(2)
  await turn()
  assert.deepEqual(started, [1])
  reads.finish(1)
  await turn()
  assert.deepEqual(started, [1, 3])
  reads.finish(3)
  add(4)
  await turn()
  assert.deepEqual(started, [1, 3, 4])
})
