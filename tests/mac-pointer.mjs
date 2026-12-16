import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { until } from './windows.mjs'

export function macPointer(dir) {
  if (process.env.TIMELINEDECK_TEST_NATIVE_POINTER !== '1') {
    console.log(
      'Native pointer injection not requested; macOS held-button logic is also tested without injection.',
    )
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

export async function nativeDrag(bin, app, panel, name) {
  const id = await panel.evaluate((win) => win.id)
  const initial = await app.evaluate(({ BrowserWindow, screen }, id) => {
    const win = BrowserWindow.fromId(id)
    const { workArea } = screen.getDisplayMatching(win.getBounds())
    const b = win.getBounds()
    win.setBounds({ ...b, x: workArea.x + 46, y: workArea.y + 46 })
    win.show()
    win.focus()
    return { bounds: win.getBounds(), workArea }
  }, id)
  const { bounds, workArea } = initial
  const fits = workArea.y + workArea.height - bounds.height
  const x = bounds.x + Math.round(bounds.width * 0.46)
  const y = bounds.y + 14
  const target = Math.min(workArea.y + workArea.height - 25, y + fits - bounds.y + 85)
  assert.ok(target > y && bounds.y + target - y > fits + 15)
  const mouse = spawn(bin, [x, y, x, target].map(String))
  const end = once(mouse, 'close')
  try {
    const line = await Promise.race([
      once(mouse.stdout, 'data').then(([data]) => String(data)),
      end.then(([code]) => {
        throw Error(name + ' native pointer stopped early (' + code + ')')
      }),
    ])
    assert.match(String(line), /holding/)
    const position = async () => (await panel.evaluate((win) => win.getBounds())).y
    await until(async () => (await position()) > fits + 12, name + ' did not move through the native drag', 700)
    const during = await position()
    await wait(390)
    assert.equal(await position(), during, name + ' was corrected while the physical button state was held')
    assert.deepEqual(await end, [0, null], name + ' native input did not release')
    await until(async () => (await position()) === fits, name + ' was not corrected after button release')
    console.log(name + ' held native window drag remained outside work area and corrected on release')
  } finally {
    await end
  }
}
