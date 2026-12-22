import test from 'node:test'
import assert from 'node:assert/strict'
import {
  allPosts,
  matchesFilter,
  postLanguage,
  postRules,
  regionCode,
  updateFilter,
  validFilter,
} from '@timelinedeck/core/filters'
import {
  columnDisplay,
  defaults,
  filtersPosts,
  id,
  initialState,
  makeColumn,
  register,
} from '@timelinedeck/core/model'

test('region and language limits apply independently to quotes and replies', () => {
  for (const [field, other, selected, excluded, free] of [
    ['regions', 'languages', 'JP', 'US', 'en'],
    ['languages', 'regions', 'ja', 'en', 'US'],
  ]) {
    const scope = { [field]: [selected, excluded], [other]: [free] }
    const custom = updateFilter(updateFilter(allPosts, 'quotes', scope), 'replies', scope)
    assert.ok(filtersPosts({ filter: custom }, false))
    const narrowed = updateFilter(custom, 'timeline', { [field]: [selected] })
    assert.ok(validFilter(narrowed))
    for (const key of ['quotes', 'replies']) {
      assert.deepEqual(narrowed[key], { [field]: [selected], [other]: [free] })
      assert.equal(validFilter({ ...narrowed, [key]: scope }), false)
    }
    const cleared = updateFilter(narrowed, 'timeline', { [field]: [] })
    assert.deepEqual(updateFilter(cleared, 'quotes', scope).quotes, scope)
  }
})

test('quotes and replies use only their own limits and must satisfy both when combined', () => {
  const filter = {
    ...allPosts,
    quotes: { regions: ['JP'], languages: [] },
    replies: { regions: [], languages: ['en'] },
  }
  const visible = (quote, reply, lang, region) =>
    postRules(filter, quote, reply).rules.every((rule) => matchesFilter(rule, lang, region))
  assert.ok(visible(false, false, 'ja', 'US'))
  assert.ok(visible(true, false, 'ja', 'JP'))
  assert.ok(!visible(true, false, 'en', 'US'))
  assert.ok(visible(false, true, 'en', 'US'))
  assert.ok(!visible(false, true, 'ja', 'JP'))
  assert.ok(visible(true, true, 'en', 'JP'))
  assert.ok(!visible(true, true, 'ja', 'JP'))
  assert.ok(!visible(true, true, 'en', 'US'))
})

test('public region labels and post languages are independent, unknown values require an explicit match', () => {
  const filter = { regions: ['JP', 'US'], languages: ['ja', 'en'], showRegion: true }
  assert.ok(validFilter(filter))
  assert.equal(regionCode('Japan'), 'JP')
  assert.equal(regionCode('日本'), 'JP')
  assert.equal(regionCode('East Asia & Pacific'), 'eap')
  assert.equal(postLanguage('zh-Hant'), 'zh')
  assert.equal(postLanguage('zxx'), 'unknown')
  assert.ok(matchesFilter(filter, postLanguage('en-GB'), regionCode('Japan')))
  assert.ok(matchesFilter(filter, postLanguage('ja'), regionCode('United States')))
  assert.equal(matchesFilter(filter, 'ja', regionCode('East Asia and Pacific')), false)
  assert.equal(matchesFilter(filter, postLanguage(null), 'JP'), false)
  assert.equal(matchesFilter(filter, 'ja', regionCode('Unavailable')), false)
  assert.ok(matchesFilter({ ...filter, regions: ['unknown'] }, 'ja', 'unknown'))
  assert.equal(validFilter({ ...filter, languages: ['ja', 'ja'] }), false)
  assert.equal(validFilter({ ...filter, regions: ['unknown', 'zz'] }), false)
})

test('columns follow account overrides live, even when the override removes all restrictions', () => {
  const filter = { regions: ['JP'], languages: ['ja'], showRegion: true }
  const profile = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.prefs = { ...state.prefs, defaults: { ...defaults, filter } }
  const column = makeColumn(profile, 'home', state.prefs.defaults)
  assert.equal(column.filter, undefined)
  assert.deepEqual(columnDisplay(state, column).filter, filter)
  state.profiles[0].filter = { regions: [], languages: [], showRegion: false }
  assert.deepEqual(columnDisplay(state, column).filter, state.profiles[0].filter)
  const tile = { ...column, filter: { ...allPosts, languages: ['en'] } }
  assert.deepEqual(columnDisplay(state, tile).filter, tile.filter)
  state.profiles[0].filter = filter
  assert.deepEqual(columnDisplay(state, { ...column, filter: allPosts }).filter, allPosts)
  assert.deepEqual(state.prefs.defaults.filter, filter)
})
