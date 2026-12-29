import assert from 'node:assert/strict'
import test from 'node:test'
import { VerificationBackend, report, scenarios } from './spa/verify.mjs'

const complete = Object.entries(scenarios).flatMap(([tile, { operations, refresh }]) =>
  (refresh ? ['initial', 'refresh', 'scroll'] : ['initial']).map((step) => ({
    app: 'electron',
    tile,
    step,
    observed: 1,
    requests: [operations[0]],
  })),
)
const verify = (rows) => report(['electron'], rows)

test('all five visible tiles pass without a benchmark beacon', () => {
  assert.equal(verify(complete).ok, true)
  assert.equal(verify(complete.filter((r) => r.tile !== 'search')).ok, false)
  assert.equal(verify(complete.filter((r) => r.step === 'initial')).ok, false)
})

test('an automatic fetch alone cannot pass a refresh; duplicate new posts also fail', () => {
  for (const [observed, requests, error] of [
    [0, ['SearchTimeline'], 'missing-content'],
    [2, ['SearchTimeline'], 'duplicate'],
    [1, [], 'missing-request'],
  ]) {
    const rows = complete.map((r) =>
      r.tile === 'search' && r.step === 'refresh' ? { ...r, observed, requests } : r,
    )
    const result = verify(rows)
    assert.equal(result.ok, false)
    assert.deepEqual(
      result.results.filter((r) => r.error).map((r) => r.error),
      [error],
    )
  }
})

test('controlled feeds publish one new post, paginate, and can omit only search', () => {
  const backend = new VerificationBackend()
  const search = (cursor) =>
    backend.graphql('SearchTimeline', { rawQuery: 'x', cursor }, Date.now()).search_by_raw_query.search_timeline
      .timeline.instructions[0].entries
  const rows = search()
  const top = rows.at(-2).content.value
  const bottom = rows.at(-1).content.value
  assert.match(JSON.stringify(rows), /DeckCheck\[search\/0\]/)
  assert.doesNotMatch(JSON.stringify(search(top)), /DeckCheck/)
  backend.newest = 1
  assert.deepEqual(JSON.stringify(search(top)).match(/DeckCheck\[search\/1\]/g), ['DeckCheck[search/1]'])
  assert.match(JSON.stringify(search(bottom)), /DeckCheck\[search\/-20\]/)
  const broken = new VerificationBackend('SearchTimeline')
  assert.equal(broken.graphql('SearchTimeline', {}, Date.now()), undefined)
  assert.ok(broken.graphql('HomeTimeline', {}, Date.now()))
})
