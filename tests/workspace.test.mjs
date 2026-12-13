import test from 'node:test'
import assert from 'node:assert/strict'
import { id, initialState, register, validState } from '../src/model.ts'
import { applyChange, deckOptions } from '../src/workspace.ts'

test('old sidebar and on-top preferences are inherited once and false overrides remain local', () => {
  const old = initialState()
  const previous = { pinSidebar: true, narrowSidebar: true, alwaysOnTop: true }
  old.prefs = { ...old.prefs, ...previous }
  const other = id()
  const created = applyChange(old, old.active, { type: 'create-deck', id: other, title: 'Work' })
  const next = applyChange(created, other, { type: 'window', patch: { pinSidebar: false, alwaysOnTop: false } })
  assert.deepEqual(deckOptions(next.decks[0], next.prefs), previous)
  assert.deepEqual(deckOptions(next.decks[1], next.prefs), { ...previous, pinSidebar: false, alwaysOnTop: false })
  assert.ok(validState(next))
  next.decks[1].pinSidebar = 'false'
  assert.equal(validState(next), false)
})

test('a late editor cannot restore a removed column, a deleted deck or a previous primary account', () => {
  let state = initialState()
  const origin = state.active
  const column = state.decks[0].columns[0].id
  state = applyChange(state, origin, { type: 'remove-column', id: column })
  state = applyChange(state, origin, { type: 'edit-column', id: column, patch: { title: 'Late title' } })
  assert.ok(!state.decks[0].columns.some((c) => c.id === column))
  const account = { name: 'A', handle: 'one', badge: 'A', color: '#3388cc', id: id() }
  const another = { ...account, id: id(), handle: 'two' }
  state = register(register(state, account), another)
  const destination = id()
  state = applyChange(state, origin, { type: 'create-deck', id: destination, title: 'New' })
  state = applyChange(state, origin, { type: 'primary', id: another.id })
  const posted = { type: 'posted', deck: origin, profile: account.id, primary: account.id }
  assert.equal(applyChange(state, origin, posted).decks[0].lastPoster, undefined)
  state = applyChange(state, origin, { type: 'remove-deck', id: origin })
  assert.equal(state.active, destination)
  assert.throws(() => applyChange(state, origin, { type: 'window', patch: { alwaysOnTop: true } }))
  assert.deepEqual(applyChange(state, destination, posted), state)
  assert.throws(() => applyChange(state, destination, { type: 'remove-deck', id: destination }))
  assert.ok(validState(state))
})
