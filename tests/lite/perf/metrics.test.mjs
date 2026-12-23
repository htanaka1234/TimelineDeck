import { test } from 'node:test'
import assert from 'node:assert/strict'
import { family, requestWindows, summarize } from './metrics.mjs'
test('a resumed column can fit 13 requests into the first minute and 12 into the next window', () => {
  const ms = [40, 4947, 9947, 14946, 19946, 24946, 29947, 34946, 39948, 44915, 49947, 54948, 59946]
  const times = { leadMs: 2500, ms: ms.map((at) => at - 2500) }
  assert.deepEqual(requestWindows(times), { immediate: 13, transition: 1, steady: 12 })
  assert.deepEqual(requestWindows({ leadMs: 2500, ms: [-2500, 0, 57500] }), {
    immediate: 2, transition: 1, steady: 2,
  })
})
test('shared descendants count once and exited processes invalidate CPU', () => {
  assert.deepEqual(
    [
      ...family(2, [
        [3, 2],
        [4, 3],
        [4, 3],
        [5, 1],
      ]),
    ],
    [2, 3, 4],
  )
  const end = new Map([['3@1', { cpuMs: 9, cycles: 900, privateBytes: 100, workingSet: 200 }]])
  const stable = summarize(new Map([['3@1', { cpuMs: 6, cycles: 520 }]]), end)
  assert.equal(stable.cpuMs, 3)
  assert.equal(stable.cycles, 380)
  const replaced = summarize(new Map([['3@0', { cpuMs: 6, cycles: 520 }]]), end)
  assert.equal(replaced.cpuMs, null)
  assert.equal(replaced.cycles, null)
})
