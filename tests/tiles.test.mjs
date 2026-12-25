import test from 'node:test'
import assert from 'node:assert/strict'
import {
  initialState,
  validState,
  id,
  register,
  makeColumn,
  makeWebTile,
  defaults,
} from '@timelinedeck/core/model'
import { keyAction } from '@timelinedeck/core/shortcuts'
import { applyChange } from '@timelinedeck/core/workspace'
import { stacks, dragPair } from '@timelinedeck/core/tiles'

function fixture() {
  let s = initialState()
  const tiles = () => s.decks[0].columns
  const ids = tiles().map((t) => t.id)
  function apply(action) {
    s = applyChange(s, s.active, action)
    assert.ok(validState(JSON.parse(JSON.stringify(s))))
  }
  const move = (i, j, side) => apply({ type: 'place-tile', id: ids[i], drop: { target: ids[j], side } })
  const height = (i, unit, value) => apply({ type: 'edit-column', id: ids[i], patch: { height: { unit, value } } })
  return { tiles, ids, apply, move, height }
}

test('legacy decks, stack insertion, shared width and new rightmost tiles keep reading order', () => {
  const { tiles, ids, apply, move } = fixture()
  const layout = () => stacks(tiles()).map((g) => g.map((t) => ids.indexOf(t.id)))
  assert.deepEqual(layout(), [[0], [1], [2], [3]])
  move(2, 0, 'above')
  move(1, 0, 'below')
  assert.deepEqual(layout(), [[2, 0, 1], [3]])
  apply({ type: 'edit-column', id: ids[0], patch: { width: 355 } })
  assert.deepEqual(tiles()[0].overrides.active, {})
  assert.deepEqual(
    tiles().map((t) => t.width),
    [355, 355, 355, 0],
  )
  const copy = { ...tiles()[1], id: id() }
  apply({ type: 'add-column', column: copy })
  assert.deepEqual(layout(), [[2, 0, 1], [3], [-1]])
  assert.equal(tiles().at(-1).height, undefined)
  move(2, 3, 'after')
  assert.deepEqual(layout(), [[0, 1], [3], [2], [-1]])
  apply({ type: 'remove-column', id: ids[0] })
  assert.deepEqual(layout(), [[1], [3], [2], [-1]])
  assert.equal(tiles()[0].stack, undefined)
  assert.equal(keyAction({ key: 'Home', ctrlKey: true }, false), 'firstTile')
  assert.equal(keyAction({ key: 'End', ctrlKey: true }, false), 'lastTile')
  assert.equal(keyAction({ key: 'End', ctrlKey: true }, true), '')
})

test('a late resize cannot undo a new height lock or target a reordered stack', () => {
  const { move, height, tiles, ids, apply } = fixture()
  move(1, 0, 'below')
  const sizes = ids.slice(0, 2).map((id, i) => ({ id, height: { unit: '%', value: [30, 70][i] } }))
  const resize = () => apply({ type: 'resize-tiles', sizes })
  resize()
  assert.deepEqual(
    tiles()
      .slice(0, 2)
      .map((t) => t.height.value),
    [30, 70],
  )
  height(0, 'px', 250)
  const locked = structuredClone(tiles())
  resize()
  assert.deepEqual(tiles(), locked)
  height(0, '%', 50)
  apply({ type: 'move-column', id: ids[0], to: 1 })
  assert.deepEqual(
    tiles()
      .slice(0, 2)
      .map((t) => t.id),
    [ids[1], ids[0]],
  )
  const reordered = structuredClone(tiles())
  resize()
  assert.deepEqual(tiles(), reordered)
})

test('resetting widths restores auto sizing for every tile in the active deck', () => {
  let state = initialState()
  const active = state.active
  const first = state.decks[0].columns[0].id
  const other = id()
  const web = makeWebTile(340, 'https://example.org/')
  state = applyChange(state, active, { type: 'add-column', column: web, below: first })
  state = applyChange(state, active, { type: 'edit-column', id: first, patch: { width: 380 } })
  state = applyChange(state, active, {
    type: 'edit-column',
    id: web.id,
    patch: { height: { unit: 'px', value: 172 } },
  })
  state = applyChange(state, active, { type: 'add-column', column: makeWebTile(410) })
  state = applyChange(state, active, { type: 'create-deck', id: other, title: 'Other' })
  state = applyChange(state, other, { type: 'add-column', column: makeWebTile(490) })

  const saved = structuredClone(state)
  const reset = applyChange(state, active, { type: 'reset-widths' })
  assert.ok(validState(reset))
  assert.deepEqual(state, saved)
  for (const column of saved.decks[0].columns) {
    column.width = 0
    column.overrides.active.display = {
      width: 0,
      sidebar: column.sidebar,
      header: column.header,
      composer: column.composer,
    }
  }
  assert.deepEqual(reset, saved)
  assert.deepEqual(applyChange(reset, active, { type: 'reset-widths' }), reset)
})

test('height locks survive equalization, moving between stacks, and adjacent drags', () => {
  const { tiles, ids, apply, move, height } = fixture()
  move(1, 0, 'below')
  move(2, 1, 'below')
  height(0, 'px', 200)
  height(1, '%', 60)
  const sizes = () =>
    tiles()
      .slice(0, 3)
      .map((t) => t.height?.value)
  assert.deepEqual(sizes(), [200, 60, 40])
  apply({ type: 'equalize', lower: ids[1] })
  assert.deepEqual(sizes(), [200, 60, 40])
  apply({ type: 'equalize', lower: ids[2] })
  assert.deepEqual(sizes(), [200, 50, 50])
  const drag = dragPair(stacks(tiles())[0], [200, 300, 300], 1, 100)
  apply({ type: 'resize-tiles', sizes: drag.map(({ id, height }) => ({ id, height })) })
  assert.deepEqual(sizes(), [300, 40, 60])
  apply({ type: 'equalize' })
  assert.deepEqual(sizes(), [300, 50, 50])
  move(0, 3, 'below')
  assert.deepEqual(tiles().at(-1).height, { unit: 'px', value: 300 })
  height(0, '%', 40)
  assert.deepEqual(
    tiles()
      .slice(-2)
      .map((t) => t.height.value),
    [60, 40],
  )
})

test('removing an account rekeys the remaining tiles and preserves locked heights', () => {
  let state = initialState()
  const account = () => ({ id: id(), name: 'Test', handle: 'test', badge: 'T', color: '#333333' })
  const a = account(),
    b = { ...account(), handle: 'other' }
  state = register(register(state, a), b)
  const first = makeColumn(a, 'home', defaults)
  const second = makeColumn(b, 'home', defaults)
  const third = makeColumn(b, 'notifications', defaults)
  function apply(action) {
    state = applyChange(state, state.active, action)
  }
  apply({ type: 'add-column', column: first })
  apply({ type: 'add-column', column: second, below: first.id })
  apply({ type: 'add-column', column: third, below: second.id })
  apply({ type: 'edit-column', id: third.id, patch: { height: { unit: 'px', value: 293 } } })
  apply({ type: 'remove-profile', id: a.id })
  assert.ok(validState(state))
  const remaining = state.decks[0].columns
  assert.deepEqual(
    remaining.map((t) => t.stack),
    [second.id, second.id],
  )
  assert.equal(remaining[1].height.value, 293)
  remaining[0].height = { unit: 'px', value: -1 }
  assert.equal(validState(state), false)
})
