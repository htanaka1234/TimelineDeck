import test from 'node:test'
import assert from 'node:assert/strict'
import { id, initialState, register } from '@timelinedeck/core/model'
import { readLiteSettings } from '../apps/lite/settings.mjs'

test('Lite migrates shared searches once, without carrying source storage or browser data', () => {
  let state = initialState()
  for (const handle of ['alice', 'bob']) {
    state = register(state, { id: id(), name: handle, handle, badge: 'T', color: '#125689' })
  }
  for (const p of state.profiles) delete p.searches
  state.searches = ['https://x.com/search?q=lite']
  state.storage = { profile: 'old profile', session: 'old session' }
  state.profiles[0].cookies = ['private']
  state.extensions = ['private']
  const imported = readLiteSettings('\uFEFF' + JSON.stringify(state))
  assert.deepEqual(imported.searches, [])
  assert.deepEqual(imported.profiles[0].searches, state.searches)
  imported.profiles[0].searches.push('https://x.com/search?q=a')
  assert.deepEqual(imported.profiles[1].searches, state.searches)
  const saved = JSON.stringify(imported)
  assert.doesNotMatch(saved, /old profile|old session|private/)
  assert.deepEqual(readLiteSettings(saved), imported)
})

test('Lite rejects malformed settings before they can become restore candidates', () => {
  for (const input of ['{', '{}', JSON.stringify({ ...initialState(), active: id() })])
    assert.throws(() => readLiteSettings(input))
})
