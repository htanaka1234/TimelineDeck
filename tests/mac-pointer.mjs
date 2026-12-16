import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { until } from './windows.mjs'

export function macPointer(dir) {
  if (process.env.TIMELINEDECK_TEST_NATIVE_POINTER !== '1') {
    console.log('Native pointer injection not requested; held-button logic is also tested without injection.')
    return
  }
  const bin = path.join(dir, 'mac-pointer')
  execFileSync(
    'xcrun',
    [
      'clang++',
      '-std=c++17',
      '-framework',
      'CoreGraphics',
      '-framework',
      'CoreFoundation',
      '-o',
      bin,
      fileURLToPath(new URL('./mac-pointer.cc', import.meta.url)),
    ],
    { stdio: 'inherit' },
  )
  const probe = spawnSync(bin, ['--preflight'])
  assert.ifError(probe.error)
  if (probe.status === 77) {
    console.log('Native pointer injection unavailable in this macOS session (permission was not requested).')
    return
  }
  assert.equal(probe.status, 0)
  return bin
}

export async function nativeHeldMove(bin, app, panel, name) {
  const id = await panel.evaluate((win) => win.id)
  const initial = await app.evaluate(({ BrowserWindow, screen }, id) => {
    const win = BrowserWindow.fromId(id)
    const { workArea } = screen.getDisplayMatching(win.getBounds())
    win.setPosition(workArea.x + 45, workArea.y + 45)
    win.show()
    win.focus()
    return { bounds: win.getBounds(), workArea }
  }, id)
  const { bounds, workArea } = initial
  const fits = workArea.y + workArea.height - bounds.height
  // Press over an inert test window, then move the real target window
  // programmatically. Unlike a title-bar drag this bypasses AppKit's own
  // position constraints without replacing the native mouse-button state.
  const pad = await app.evaluate(async ({ BrowserWindow }, area) => {
    const win = new BrowserWindow({
      x: area.x + 4,
      y: area.y + 40,
      width: 36,
      height: 52,
      frame: false,
      alwaysOnTop: true,
      show: false,
    })
    await win.loadURL('data:text/html,<p>Pointer test</p>')
    win.show()
    return { id: win.id, pos: win.getBounds() }
  }, workArea)
  const mouse = spawn(bin, [pad.pos.x + 12, pad.pos.y + 18].map(String))
  const end = once(mouse, 'close')
  const position = async () => (await panel.evaluate((win) => win.getBounds())).y
  try {
    const line = await Promise.race([
      once(mouse.stdout, 'data').then(([data]) => String(data)),
      end.then(([code]) => {
        throw Error(name + ' native pointer stopped early (' + code + ')')
      }),
    ])
    assert.match(line, /holding=[01]/)
    if (line.includes('holding=0')) {
      console.log(name + ': runner accepted the pointer API but did not deliver a held button to Quartz')
      return
    }
    const displaced = await app.evaluate(
      ({ BrowserWindow, app }, { id, y }) => {
        const nodePath = process.getBuiltinModule('path')
        const base = app.isPackaged
          ? process.resourcesPath
          : nodePath.resolve('node_modules/.cache/timelinedeck', process.arch)
        const native = process.getBuiltinModule('module').createRequire(nodePath.resolve('package.json'))(
          nodePath.join(base, 'mac-window.node'),
        )
        const win = BrowserWindow.fromId(id)
        const down = native.primaryButtonDown()
        win.setPosition(win.getBounds().x, y)
        win.emit('move')
        return { down, y: win.getBounds().y }
      },
      { id, y: fits + 30 },
    )
    assert.equal(displaced.down, true, name + ' did not observe the injected Quartz button hold')
    assert.ok(displaced.y > fits + 12, name + ' never reached the out-of-work-area test position')
    await wait(440)
    assert.equal(await position(), displaced.y, name + ' was corrected while the native button state was held')
    assert.deepEqual(await end, [0, null], name + ' native input did not release')
    await until(async () => (await position()) === fits, name + ' was not corrected after button release')
    console.log(name + ' held native button preserved the displaced window until release')
  } finally {
    await end
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), pad.id)
  }
}
