import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { panelBounds, switchPlacement, windowPlacement } from '@timelinedeck/core/geometry'
import { initialState, id } from '@timelinedeck/core/model'
import { WindowPositions } from '@timelinedeck/platform/positions'

const work = { x: -1600, y: 0, width: 1600, height: 1000 }
const normal = { x: -1200, y: 80, width: 800, height: 660, maximized: false }

test('restoring ignores duplicate and removed decks but keeps bounds for closed decks', () => {
  const state = initialState()
  const first = state.active,
    second = id(),
    removed = id()
  state.decks.push({ ...state.decks[0], id: second, columns: [] })
  const file = path.join(mkdtempSync(path.resolve('.test-positions-')), 'window.json')
  writeFileSync(
    file,
    JSON.stringify({
      open: [removed, second, second],
      positions: { [first]: normal, [second]: { ...normal, maximized: true }, [removed]: normal },
    }),
  )
  const windows = new WindowPositions(file, state)
  assert.deepEqual(windows.open, [second])
  assert.equal(windows.get(second).maximized, true)
  assert.deepEqual(windows.get(first), normal)
  assert.equal(windows.get(removed), undefined)
  state.decks.pop()
  windows.save([first], state)
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { open: [first], positions: { [first]: normal } })
})

test('a demo restart recovers its previous bounds even if the deck ID was regenerated', () => {
  const state = initialState()
  const file = path.join(mkdtempSync(path.resolve('.test-positions-')), 'window.json')
  const old = id()
  writeFileSync(file, JSON.stringify({ open: [old], positions: { [old]: normal } }))
  const windows = new WindowPositions(file, state)
  assert.deepEqual(windows.open, [state.active])
  assert.deepEqual(windows.get(state.active), normal)
  writeFileSync(file, '{')
  const fallback = new WindowPositions(file, state)
  assert.deepEqual(fallback.open, [state.active])
  assert.equal(fallback.get(state.active), undefined)
})

test('startup discards invalid bounds while an in-place deck switch preserves the current origin', () => {
  const startup = (saved) => windowPlacement(640, work, [{ id: 1, workArea: work }], saved)
  assert.deepEqual(startup({ ...normal, width: 0, maximized: true }), startup())
  assert.deepEqual(startup({ ...normal, width: 500, height: 400, maximized: true }), {
    bounds: { x: normal.x, y: normal.y, width: 640, height: 400 },
    maximized: true,
  })
  const saved = { x: 100, y: 100, width: 500, height: 720, maximized: true }
  assert.deepEqual(switchPlacement(normal, 640, work, saved), {
    bounds: { x: normal.x, y: normal.y, width: 640, height: 720 },
    maximized: true,
  })
})

test('a quarter-screen deck keeps its height after restart and deck switching', () => {
  const quarter = { x: -800, y: 500, width: 800, height: 500 }
  const saved = { ...quarter, maximized: false }
  assert.deepEqual(windowPlacement(320, work, [{ id: 1, workArea: work }], saved).bounds, quarter)
  assert.deepEqual(switchPlacement(normal, 320, work, saved).bounds, { ...quarter, x: normal.x, y: normal.y })
})

test('settings fit a small secondary work area even when the owner is partly offscreen', () => {
  const small = { x: -600, y: 50, width: 600, height: 340 }
  assert.deepEqual(panelBounds('settings', normal, small, 3), {
    ...small,
    minWidth: small.width,
    minHeight: small.height,
  })
})
