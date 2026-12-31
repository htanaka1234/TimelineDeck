import test from 'node:test'
import assert from 'node:assert/strict'
import { id, initialState, makeColumn, register, validState } from '@timelinedeck/core/model'
import { parseSettings } from '@timelinedeck/core/settings'
import { applyChange } from '@timelinedeck/core/workspace'
import { sharedSettings } from '../apps/electron/src/shared-settings.ts'

const filter = { languages: ['ja'], regions: [], showRegion: false }
function setup() {
  let state = register(initialState(), { id: id(), name: 'a', handle: 'alice', badge: 'T', color: '#125689' })
  const [profile] = state.profiles
  const words = ['one', 'two', 'three'].map((pattern) => ({ id: id(), pattern, ignoreCase: false }))
  state.prefs = { ...state.prefs, sharedSpa: false, blockedWords: words }
  const first = makeColumn(profile, 'home', state.prefs.defaults)
  const second = {
    ...makeColumn(profile, 'home', state.prefs.defaults),
    refreshSeconds: 300,
    wordIds: [words[0].id, words[1].id],
    showReposts: false,
    overrides: { active: { refreshSeconds: 300, filter }, paused: {} },
  }
  const deck = state.decks[0]
  state = { ...state, active: deck.id, decks: [{ ...deck, columns: [first, second] }] }
  assert.ok(validState(state))
  return { state, first, second, words }
}
// The same path as both hosts: apply, share, save as JSON, read again.
function change(state, value) {
  const next = sharedSettings(applyChange(state, state.active, value), state)
  assert.ok(validState(next))
  return parseSettings(JSON.stringify(next), {}).state
}
const share = (state, sharedSpa) => change(state, { type: 'preferences', patch: { sharedSpa } })
const tile = (state, { id }) => state.decks[0].columns.find((c) => c.id === id)
const own = ({ refreshSeconds, wordIds, showReposts, overrides }) => ({
  refreshSeconds,
  wordIds: wordIds ?? [],
  showReposts,
  interval: overrides.active.refreshSeconds,
  filter: overrides.active.filter,
})

test('turning shared timelines off restores the settings that sharing replaced', () => {
  const { state, first, second } = setup()
  let next = share(state, true)
  assert.deepEqual(own(tile(next, second)), own(first))
  next = sharedSettings(next)
  next = share(next, false)
  assert.deepEqual(own(tile(next, first)), own(first))
  assert.deepEqual(own(tile(next, second)), own(second))
  assert.ok(next.decks[0].columns.every((c) => !('unshared' in c)))
  assert.equal(sharedSettings(next), next)
})

test('an edit made while sharing stays with the edited tile only', () => {
  const { state, first, second, words } = setup()
  let next = share(state, true)
  const patch = { refreshSeconds: 120, wordIds: [words[2].id] }
  next = change(next, { type: 'edit-column', id: second.id, patch })
  assert.equal(tile(next, first).refreshSeconds, 120)
  assert.deepEqual(tile(next, first).wordIds, patch.wordIds)
  next = share(next, false)
  assert.deepEqual(own(tile(next, first)), own(first))
  assert.deepEqual(own(tile(next, second)), {
    ...own(second),
    refreshSeconds: 120,
    interval: 120,
    wordIds: words.map((w) => w.id),
  })
})

test('a tile gets its own settings back when no other tile has its timeline', () => {
  const { state, first, second } = setup()
  const next = change(share(state, true), { type: 'remove-column', id: first.id })
  assert.deepEqual(own(tile(next, second)), own(second))
})

test('restored settings follow later changes to words and defaults', () => {
  const { state, first, second, words } = setup()
  // Let the first tile's settings be replaced, so that it remembers an inherited interval.
  let next = share({ ...state, decks: [{ ...state.decks[0], columns: [second, first] }] }, true)
  assert.equal(tile(next, first).refreshSeconds, 300)
  next = change(next, { type: 'remove-word', id: words[0].id })
  next = change(next, {
    type: 'preferences',
    patch: { defaults: { ...next.prefs.defaults, refreshSeconds: 90 } },
  })
  next = share(next, false)
  assert.equal(tile(next, first).refreshSeconds, 90)
  assert.deepEqual(tile(next, second).wordIds, [words[1].id])

  next = change(share(state, true), { type: 'remove-word', id: words[0].id })
  assert.deepEqual(tile(share(next, false), second).wordIds, [words[1].id])
})

test('settings with invalid remembered values are rejected', () => {
  const { state, second } = setup()
  const next = share(state, true)
  tile(next, second).unshared.refreshSeconds = -1
  assert.equal(validState(next), false)
})
