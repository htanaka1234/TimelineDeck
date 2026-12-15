import assert from 'node:assert/strict'
import test from 'node:test'
import { nearbyHeads, updateHeads } from '@timelinedeck/core/timeline-heads'

test('a virtualized start follows a measured neighbour and snaps to its own row on remount', () => {
  const original = [
    { id: 'C', y: 0 },
    { id: 'B', y: 290 },
    { id: 'A', y: 490 },
  ]
  const after = updateHeads(
    original,
    [
      { id: 'D', y: 0 },
      { id: 'C', y: 320 },
    ],
    true,
    900,
    200,
  )
  assert.deepEqual(
    after.map((h) => h.y),
    [0, 320, 610, 810],
  )
  const remeasured = updateHeads(after, [{ id: 'A', y: 837 }], false, 0, 200)
  assert.deepEqual(nearbyHeads(remeasured, 812, 1500), { up: 610, down: 837 })
  assert.deepEqual(nearbyHeads(remeasured, 840, 1500), { up: 837, down: undefined })
  assert.deepEqual(nearbyHeads(remeasured, 510, 510), { up: 320, down: undefined })
})

test('a full viewport of new posts shifts unmounted starts once, without consuming slots on repeat', () => {
  const previous = [
    { id: 'B', y: 0 },
    { id: 'A', y: 280 },
  ]
  const batch = [
    { id: 'D', y: 0 },
    { id: 'C', y: 470 },
  ]
  const changed = updateHeads(previous, batch, true, 930, 280)
  assert.deepEqual(changed, [
    { id: 'D', y: 0 },
    { id: 'B', y: 930 },
    { id: 'A', y: 1210 },
  ])
  assert.deepEqual(updateHeads(changed, batch, true, 930, 280), changed)
  assert.deepEqual(updateHeads(changed, [], true, 0, 280), changed)
})

test('unmounted starts ignore height changes while reading or when new posts shrink the page', () => {
  const heads = [
    { id: 'B', y: 0 },
    { id: 'A', y: 480 },
  ]
  const older = [{ id: 'Z', y: 1200 }]
  const scrolled = updateHeads(heads, older, false, 150, 400)
  assert.deepEqual(updateHeads(scrolled, older, false, 150, 400), heads)
  assert.deepEqual(updateHeads(heads, [], true, 150, 400), heads)
  const newest = [{ id: 'C', y: 0 }]
  assert.deepEqual(updateHeads(heads, newest, true, -200, 400), [...newest, ...heads])
})

test('a measured row shifts only older unmounted starts and can return to the top without a duplicate', () => {
  const heads = [
    { id: 'C', y: 0 },
    { id: 'B', y: 290 },
    { id: 'A', y: 490 },
  ]
  const moved = updateHeads(heads, [{ id: 'B', y: 305 }], false, 0, 400)
  assert.deepEqual(moved, [heads[0], { id: 'B', y: 305 }, { id: 'A', y: 505 }])
  const rows = [
    { id: 'B', y: 0 },
    { id: 'C', y: 180 },
    { id: 'A', y: 460 },
  ]
  assert.deepEqual(updateHeads(moved, rows, true, 180, 400), [rows[0], rows[2]])
})

test('keep the first saved start, accumulate short batches, and evict only after a full tile', () => {
  let heads = []
  const insert = (id, gap, expected) => {
    const rows = [{ id, y: 0 }, ...heads.map((h) => ({ ...h, y: h.y + gap }))]
    heads = updateHeads(heads, rows, true, gap, 400)
    assert.deepEqual(
      heads.map((h) => h.id),
      expected.split(''),
    )
  }
  insert('A', 0, 'A')
  insert('B', 150, 'BA')
  insert('C', 249, 'CA')
  insert('D', 1, 'DA')
  insert('E', 400, 'EDA')
  insert('F', 140, 'FEDA')
  insert('G', 260, 'GEDA')
  insert('H', 10, 'HGED')
  assert.deepEqual(
    heads.map((h) => h.y),
    [0, 10, 410, 810],
  )
})

test('the measured distance at handoff includes reflow, without saving a scroll through older rows', () => {
  const heads = [
    { id: 'B', y: 0 },
    { id: 'A', y: 300 },
  ]
  const rows = [
    { id: 'C', y: 0 },
    { id: 'B', y: 180 },
    { id: 'A', y: 580 },
  ]
  const scrolled = updateHeads(heads, rows, false, 280, 400)
  assert.deepEqual(scrolled, rows.slice(1))
  assert.deepEqual(updateHeads(scrolled, rows, true, 280, 400), rows)
  assert.deepEqual(updateHeads(scrolled, rows, true, 280, 401), [rows[0], rows[2]])
})
