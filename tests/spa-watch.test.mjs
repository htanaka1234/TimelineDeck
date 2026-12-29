import assert from 'node:assert/strict'
import test from 'node:test'
import { cachedAssets, compare, exclusive } from './spa/watch.mjs'
import { cdn } from './spa/snapshot.mjs'

const version = (build, operations = {}) => ({
  snapshot: { manifest: { build } },
  observation: { operations, missing: [], dom: {} },
})
test('observation and baseline have separate lifetimes', async () => {
  const base = version('one')
  const candidate = version('two')
  const calls = []
  const verify = async (v) => {
    calls.push(v)
    return { ok: v === base }
  }
  assert.equal((await compare({ candidate, verify })).status, 'needs-baseline')
  assert.equal((await compare({ base, candidate: version('one'), verify })).status, 'unchanged')
  assert.deepEqual(calls, [])
  assert.equal((await compare({ candidate: base, initialize: true, verify })).status, 'initialized')
  assert.equal((await compare({ base, candidate, verify })).status, 'candidate-failed')
  assert.equal((await compare({ base, candidate, verify })).status, 'candidate-failed')
  assert.deepEqual(calls, [base, base, candidate, base, candidate])
  assert.equal((await compare({ base: candidate, candidate: base, verify })).status, 'baseline-failed')
  assert.equal(calls.at(-1), candidate)
  candidate.observation.missing.push('SearchTimeline')
  assert.equal((await compare({ base, candidate, verify })).status, 'incomplete')
  assert.equal(calls.length, 6)
})
test('response-only change is not silently promoted', async () => {
  const result = await compare({
    base: version(1),
    candidate: version(1, { newRead: {} }),
    verify: async () => ({ ok: true }),
  })
  assert.equal(result.status, 'contract-review')
  assert.deepEqual(result.changes, ['operations'])
})
test('lock excludes overlapping runs and releases after error', async () => {
  await exclusive(async (port) => {
    await assert.rejects(
      exclusive(() => assert.fail(), port),
      { code: 'EADDRINUSE' },
    )
  }, 0)
  await assert.rejects(
    exclusive(() => {
      throw Error('interrupted')
    }, 0),
    /interrupted/,
  )
})
test('immutable assets use verified local content and mutable assets are rechecked', async () => {
  const url = cdn + 'main.abcdef123.js'
  const request = async () => new Response('fresh')
  const fetchAsset = cachedAssets(
    { dir: import.meta.dirname, files: { [url]: { path: 'spa-watch.test.mjs', type: 'text/javascript' } } },
    request,
  )
  assert.match(await (await fetchAsset(url)).text(), /immutable assets/)
  assert.equal(await (await fetchAsset('https://abs.twimg.com/favicons/twitter.3.ico')).text(), 'fresh')
})
