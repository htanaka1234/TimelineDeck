import test from 'node:test'
import assert from 'node:assert/strict'
import search from './fixtures/spa/search.json' with { type: 'json' }
import { assess, adaptTimeline, contractFor } from './spa/contract.mjs'
import { Backend } from './spa/responses.mjs'

test('a changed response path and nested cursor replay without replacing the original format', () => {
  const moved = JSON.parse(
    JSON.stringify(search)
      .replaceAll('search_timeline.timeline', 'timeline')
      .replaceAll('content.', 'content.cursor.'),
  )
  const { contract } = assess(search, moved)
  const backend = new Backend()
  const read = () => backend.graphql('SearchTimeline', { rawQuery: 'example' }, Date.now())
  assert.equal(read().search_by_raw_query.timeline, undefined)
  const { timeline } = adaptTimeline(read(), 'SearchTimeline', contract).search_by_raw_query
  assert.match(timeline.instructions[0].entries.at(-1).content.cursor.value, /^bottom:/)
  assert.match(
    read().search_by_raw_query.search_timeline.timeline.instructions[0].entries.at(-1).content.value,
    /^bottom:/,
  )
})
test('only known aliases with matching structure are interchangeable', () => {
  const home = JSON.parse(
    JSON.stringify(search).replaceAll('search_by_raw_query.search_timeline.timeline', 'home.home_timeline_urt'),
  )
  assert.deepEqual(assess({ HomeTimeline: home.SearchTimeline }, { HomeLatestTimeline: home.SearchTimeline }), {
    contract: {},
  })
  assert.equal(assess(search, { Unknown: search.SearchTimeline }).status, 'unknown-contract')
  assert.equal(contractFor({ SearchTimeline: { response: {} } }), undefined)
  const broken = structuredClone(search)
  const fields = broken.SearchTimeline.response
  fields[Object.keys(fields).at(-1)] = 'number'
  assert.equal(assess(search, broken).status, 'unknown-contract')
})
