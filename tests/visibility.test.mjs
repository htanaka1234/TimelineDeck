import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import koffi from 'koffi'
import { displayOff } from '@timelinedeck/platform/display'
import { macExposed, workAreaFit } from '@timelinedeck/platform/mac-window'
import {
  fitWindow,
  halfCovered,
  moveBetweenDisplays,
  restoreWindow,
  subtractRect,
  tileVisible,
} from '@timelinedeck/core/geometry'

async function visibilityFixture(t, platform, native) {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { outputFiles } = await build({
    entryPoints: ['apps/electron/src/visibility.ts'],
    bundle: true,
    platform: 'node',
    external: ['electron', '@timelinedeck/platform/display', './environment'],
    write: false,
    define: { 'process.platform': JSON.stringify(platform) },
  })
  const require = createRequire(import.meta.url)
  const powerMonitor = new EventEmitter()
  const electron = { powerMonitor, BrowserWindow: { getAllWindows: () => [] } }
  const module = {}
  const tick = t.mock.fn((check) => check())
  runInNewContext(outputFiles[0].text, {
    module,
    require(id) {
      if (id === 'electron') return electron
      if (id === './environment') return { nativeResources: { loadMacWindow: () => native } }
      if (id === '@timelinedeck/platform/display') return { watchDisplay: () => native }
      return require(id)
    },
    __dirname: import.meta.dirname,
    process,
    Buffer,
    setInterval: (check, delay) => setInterval(() => tick(check), delay),
    clearInterval,
  })
  const win = Object.assign(new EventEmitter(), {
    isVisible: () => true,
    isMinimized: () => false,
    isDestroyed: () => false,
  })
  t.after(() => win.emit('closed'))
  return { watchVisibility: module.exports.watchVisibility, win, powerMonitor, electron, tick }
}

test('Linux refresh resumes only after the last minimize, hide and suspend reason clears', async (t) => {
  // No global coordinates, screen-lock reading or native window handles are available.
  const { watchVisibility, win, powerMonitor, tick } = await visibilityFixture(t, 'linux')
  const pauses = []
  watchVisibility(win, (paused) => pauses.push(paused), false)
  win.emit('blur')
  t.mock.timers.tick(60_000)
  assert.equal(tick.mock.callCount(), 0)
  assert.deepEqual(pauses, [])
  for (const order of [
    ['restore', 'show', 'resume'],
    ['resume', 'show', 'restore'],
    ['restore', 'resume', 'show'],
  ]) {
    win.emit('minimize')
    win.emit('hide')
    powerMonitor.emit('suspend')
    for (const event of order) {
      assert.deepEqual(pauses, [true])
      const source = event === 'resume' ? powerMonitor : win
      source.emit(event)
    }
    assert.deepEqual(pauses, [true, false])
    pauses.length = 0
  }
})

for (const platform of ['win32', 'darwin']) {
  test(`${platform} stops scans while paused and checks coverage before resuming`, async (t) => {
    const bounds = { x: 0, y: 0, width: 100, height: 100 }
    let scans = 0
    let coveredWidth = 0
    const native = {
      subscribe: () => () => {},
      powerChange: (off) => off,
      scan() {
        scans++
        if (platform === 'darwin')
          return [
            [0, 0, 100, 100],
            [0, 0, coveredWidth, 100],
          ]
        const remaining = [{ left: coveredWidth, top: 0, right: 100, bottom: 100 }]
        return { content: bounds, scale: 1, remaining }
      },
    }
    const { watchVisibility, win, powerMonitor, electron, tick } = await visibilityFixture(t, platform, native)
    powerMonitor.getSystemIdleState = () => 'active'
    electron.screen = { getAllDisplays: () => [{ bounds }], dipToScreenRect: (_, rect) => rect }
    win.getNativeWindowHandle = () => Buffer.alloc(8)
    win.getContentBounds = () => bounds
    win.getBounds = () => bounds
    win.getContentSize = () => [100, 100]
    win.hookWindowMessage = (_, notify) => win.on('display', notify)
    const changes = []
    const shouldActivate = watchVisibility(
      win,
      (paused, exposed) => {
        changes.push(paused ? 'paused' : exposed({ ...bounds, width: 50 }) ? 'both' : 'right')
      },
      false,
    )
    function assertStopped() {
      t.mock.timers.tick(60_000)
      assert.equal(scans, 1)
      assert.equal(tick.mock.callCount(), 0)
      assert.deepEqual(changes, ['both', 'paused'])
    }
    assert.deepEqual(changes, ['both'])
    powerMonitor.emit('lock-screen')
    assertStopped()
    powerMonitor.emit('suspend')
    powerMonitor.emit('unlock-screen')
    win.emit('focus')
    assertStopped()
    if (platform === 'win32') {
      win.emit('display', true)
      powerMonitor.emit('resume')
      assertStopped()
    }
    coveredWidth = 100
    if (platform === 'win32') win.emit('display', false)
    else powerMonitor.emit('resume')
    assert.equal(scans, 2)
    assert.deepEqual(changes, ['both', 'paused'])
    coveredWidth = 99
    t.mock.timers.tick(500)
    assert.equal(changes.at(-1), 'right')
    coveredWidth = 49
    t.mock.timers.tick(500)
    assert.equal(changes.at(-1), 'both')
    assert.equal(shouldActivate(bounds), false)
    coveredWidth = 50
    assert.equal(shouldActivate(bounds), true)
    assert.equal(shouldActivate({ ...bounds, x: 50, width: 50 }), false)
    assert.equal(changes.at(-1), 'both')
  })
}

test('activation counts overlapping windows once and only within the target tile', () => {
  const tile = { x: 10, y: 0, width: 100, height: 80 }
  const origin = { x: -315, y: 0 }
  const deck = { left: -300, top: 0, right: 0, bottom: 120 }
  const covered = (edge) => {
    const windows = [
      { ...deck, left: -200 },
      { ...deck, left: edge, right: -180 },
    ]
    const exposed = windows.reduce((parts, win) => parts.flatMap((r) => subtractRect(r, win)), [deck])
    return halfCovered(tile, origin, 1.5, exposed)
  }
  assert.equal(covered(-224), false)
  assert.equal(covered(-225), true)
  assert.equal(covered(-226), true)
})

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

test('macOS points support negative origins and a one-point strip without Retina conversion', () => {
  const displays = [{ left: -1400, top: -300, right: 0, bottom: 800 }]
  const frame = [-1000, -100, -100, 400]
  const content = { x: -1000, y: -80 }
  const left = { x: 10, y: 10, width: 400, height: 300 }
  const right = { ...left, x: 420 }
  const full = macExposed([frame, [-1010, -120, -583, 400]], displays)
  assert.equal(tileVisible(left, content, 1, full), false)
  assert.equal(tileVisible(right, content, 1, full), true)
  const strip = macExposed([frame, [-1010, -120, -591, 400]], displays)
  assert.equal(tileVisible(left, content, 1, strip), true)
  assert.deepEqual(macExposed(undefined, displays), displays)
})

test('a stationary macOS pointer delays fit until release; closing cancels a pending fit', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let count = 0
  let down = true
  const fit = workAreaFit(
    () => count++,
    () => down,
  )
  fit.schedule()
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(40)
    assert.equal(count, 0)
  }
  down = false
  for (let i = 0; i < 6; i++) t.mock.timers.tick(40)
  assert.equal(count, 1)
  down = true
  fit.schedule()
  t.mock.timers.tick(120)
  fit.stop()
  down = false
  t.mock.timers.tick(1000)
  assert.equal(count, 1)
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
