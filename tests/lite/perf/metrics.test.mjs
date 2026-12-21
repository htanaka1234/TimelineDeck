import { test } from 'node:test'
import assert from 'node:assert/strict'
import { family, summarize } from './metrics.mjs'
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
