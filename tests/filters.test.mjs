import test from 'node:test'
import assert from 'node:assert/strict'
import { matchesFilter, postLanguage, regionCode, validFilter } from '../src/filters.ts'
import { defaults, id, makeColumn } from '../src/model.ts'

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

test('new columns use account overrides even when the override removes all restrictions', () => {
  const filter = { regions: ['JP'], languages: ['ja'], showRegion: true }
  const display = { ...defaults, filter }
  const profile = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const old = makeColumn(profile, 'home', display)
  profile.filter = { regions: [], languages: [], showRegion: false }
  assert.deepEqual(makeColumn(profile, 'home', display).filter, profile.filter)
  assert.deepEqual(old.filter, filter)
  assert.deepEqual(display.filter, filter)
})
