import assert from 'node:assert/strict'
import test from 'node:test'
import koffi from 'koffi'
import { displayOff } from '@timelinedeck/platform/display'
import {
  fitWindow,
  moveBetweenDisplays,
  restoreWindow,
  subtractRect,
  tileVisible,
} from '@timelinedeck/core/geometry'

test('coverage stops at the tile boundary on a scaled display left of the primary monitor', () => {
  const origin = { x: -1200, y: 60 }
  const left = { x: 40, y: 20, width: 320, height: 400 }
  const right = { ...left, x: 360 }
  const deck = { left: -1200, top: 60, right: 0, bottom: 800 }
  const above = { left: -1140, top: 90, right: -660, bottom: 690 }
  const exposed = subtractRect(deck, above)
  assert.equal(tileVisible(left, origin, 1.5, exposed), false)
  assert.equal(tileVisible(right, origin, 1.5, exposed), true)
  assert.equal(tileVisible(left, origin, 1.5, subtractRect(deck, { ...above, bottom: 689 })), true)
})

test('a deck follows its monitor when displays swap sides or Windows changes scale', () => {
  const before = { id: 20, workArea: { x: -1600, y: 0, width: 1600, height: 1000 } }
  const normal = { x: -1200, y: 100, width: 800, height: 600 }
  const replacement = { id: 30, workArea: before.workArea }
  const main = { id: 10, workArea: { x: 0, y: 0, width: 1920, height: 1080 } }
  const right = { id: 20, workArea: { x: 1920, y: -200, width: 1200, height: 800 } }
  assert.deepEqual(restoreWindow(normal, before, [replacement, main, right]), {
    ...normal,
    x: 2120,
    y: -150,
  })
  const small = { id: 20, workArea: { x: 1920, y: 80, width: 720, height: 580 } }
  assert.deepEqual(restoreWindow(normal, before, [main, small]), small.workArea)
  assert.deepEqual(restoreWindow(normal, before, [main]), { ...normal, x: 0 })
  assert.deepEqual(restoreWindow(normal, undefined, [before, main]), normal)
  // A maximized deck moved to the other display must restore there as well.
  assert.deepEqual(moveBetweenDisplays(normal, before.workArea, main.workArea), {
    ...normal,
    x: 560,
    y: 120,
  })
})

test('keep visible spans, move into a work area before resizing, and handle an unplugged monitor', () => {
  const main = { x: 0, y: 30, width: 1440, height: 870 }
  const left = { x: -1280, y: 0, width: 1280, height: 1024 }
  const span = { x: -900, y: 30, width: 1900, height: 700 }
  assert.deepEqual(fitWindow(span, [main, left]), span)
  assert.deepEqual(fitWindow({ ...span, y: 0 }, [main, left]), span)
  assert.deepEqual(fitWindow({ ...span, width: 950 }, [main]), { x: 0, y: 30, width: 950, height: 700 })
  assert.deepEqual(fitWindow({ ...span, x: -1150, y: -30, width: 1330 }, [main, left]), {
    x: -1150,
    y: 30,
    width: 1330,
    height: 700,
  })
  assert.deepEqual(fitWindow({ ...span, width: 2100, height: 1400 }, [main]), main)
})

test('Windows display broadcasts pause only on off, ignoring unrelated power settings', () => {
  // POWERBROADCAST_SETTING with a four-byte display state.
  const data = Buffer.from('0ec2842b23addf4d93db05ffbd7efca5 04000000 00000000'.replaceAll(' ', ''), 'hex')
  const read = () => displayOff(koffi, koffi.address(data))
  assert.equal(read(), true)
  data.writeUInt32LE(1, 20)
  assert.equal(read(), false)
  data.writeUInt32LE(2, 20)
  assert.equal(read(), false)
  data.writeUInt32LE(0, 16)
  assert.equal(read(), undefined)
  data.writeUInt32LE(4, 16)
  data[0] ^= 1
  assert.equal(read(), undefined)
})

test('partial coverage on a second monitor leaves the deck active until the final strip is covered', () => {
  const deck = { left: -1000, top: 0, right: 200, bottom: 600 }
  const left = { left: -1600, top: -20, right: 0, bottom: 700 }
  const right = { left: 1, top: 0, right: 800, bottom: 600 }
  const visible = subtractRect(deck, left).flatMap((r) => subtractRect(r, right))
  assert.deepEqual(visible, [{ left: 0, top: 0, right: 1, bottom: 600 }])
  assert.deepEqual(
    visible.flatMap((r) => subtractRect(r, { ...right, left: 0 })),
    [],
  )
})
