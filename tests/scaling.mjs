import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { paintHiddenWindow, until } from './windows.mjs'

if (!['win32', 'darwin'].includes(process.platform)) process.exit(0)

const dir = await mkdtemp(path.resolve('.test-windows-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [
    ...(executablePath ? [] : ['.']),
    '--test-deck',
    '--user-data-dir=' + dir,
    ...(process.platform === 'win32' ? ['--force-device-scale-factor=1.25'] : []),
  ],
  env,
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await paintHiddenWindow(app, page)
  if (process.platform === 'darwin') {
    // AppKit owns the display scale. Measure it rather than claiming macOS
    // honored a Windows device-scale switch. Use real NSWindow bounds.
    const display = await app.evaluate(({ screen }) => {
      const win = globalThis.testDeck
      const display = screen.getDisplayMatching(win.getBounds())
      win.unmaximize()
      win.setBounds({ x: display.workArea.x + 35, y: display.workArea.y + 31, width: 709, height: 421 })
      win.showInactive()
      return { scale: display.scaleFactor, area: display.workArea }
    })
    await page.waitForSelector('.app:not(.maximized)')
    assert.equal(await page.evaluate(() => window.devicePixelRatio), display.scale)
    const bounds = () => app.evaluate(() => globalThis.testDeck.getBounds())
    for (const dx of [60, 91, 122]) {
      const target = { x: display.area.x + dx, y: display.area.y + 33, width: 709, height: 421 }
      await app.evaluate((_, { x, y }) => globalThis.testDeck.setPosition(x, y), target)
      assert.deepEqual(await bounds(), target)
      await page.evaluate(() => window.deck.tools('maximize'))
      await page.waitForSelector('.app.maximized')
      assert.equal(await app.evaluate(() => globalThis.testDeck.isMaximized()), true)
      await page.evaluate(() => window.deck.tools('maximize'))
      await page.waitForSelector('.app:not(.maximized)')
      assert.deepEqual(await bounds(), target)
    }
    console.log('Native macOS moves and restores preserved the window at display scale', display.scale)
  } else {
    assert.equal(await page.evaluate(() => window.devicePixelRatio), 1.25)

    // Measure the actual HWND. getBounds itself can differ by one DIP as the
    // window moves even when Windows has preserved its exact size.
    const { default: koffi } = await import('koffi')
    const user = koffi.load('user32.dll')
    const rect = user.func('int GetWindowRect(void *hwnd, _Out_ int32_t *rect)')
    const hwnd = BigInt(
      await app.evaluate(() => {
        const win = globalThis.testDeck
        win.setBounds({ x: 35, y: 31, width: 709, height: 421 })
        win.setOpacity(0)
        win.setSkipTaskbar(true)
        win.showInactive()
        return String(win.getNativeWindowHandle().readBigUInt64LE())
      }),
    )
    const size = () => {
      const b = Buffer.alloc(16)
      assert.ok(rect(hwnd, b))
      return [b.readInt32LE(8) - b.readInt32LE(0), b.readInt32LE(12) - b.readInt32LE(4)]
    }
    await page.waitForSelector('.app:not(.maximized)')
    const original = size()
    const zoomed = user.func('int IsZoomed(void *hwnd)')
    const setPos = user.func('int SetWindowPos(void *hwnd, void *after, int x, int y, int w, int h, uint32_t flags)')
    const send = user.func('intptr_t SendMessageW(void *hwnd, uint32_t msg, uintptr_t w, intptr_t l)')
    const monitor = user.func('void *MonitorFromWindow(void *hwnd, uint32_t flags)')(hwnd, 2)
    const info = Buffer.alloc(40)
    info.writeUInt32LE(info.length)
    assert.ok(user.func('int GetMonitorInfoW(void *monitor, _Inout_ int32_t *info)')(monitor, info))
    const left = info.readInt32LE(20),
      workTop = info.readInt32LE(24),
      bottom = info.readInt32LE(32)
    function move(x, y) {
      send(hwnd, 0x231, 0, 0) // WM_ENTERSIZEMOVE
      assert.ok(setPos(hwnd, null, x, y, 0, 0, 0x15)) // SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
      send(hwnd, 0x232, 0, 0) // WM_EXITSIZEMOVE
    }
    for (const dx of [60, 91, 122]) {
      move(left + dx, workTop + 33)
      await page.evaluate(() => window.deck.tools('maximize'))
      await page.waitForSelector('.app.maximized')
      assert.ok(zoomed(hwnd))
      await page.evaluate(() => window.deck.tools('maximize'))
      await page.waitForSelector('.app:not(.maximized)')
      assert.ok(!zoomed(hwnd))
      assert.deepEqual(size(), original)
    }
    const top = () => {
      const b = Buffer.alloc(16)
      assert.ok(rect(hwnd, b))
      return b.readInt32LE(4)
    }
    move(left + 45, workTop - 25)
    await until(() => Math.abs(top() - workTop) <= 1, 'Caption remained above the work area')
    assert.deepEqual(size(), original)
    move(left + 45, bottom - original[1] + 25)
    await until(() => Math.abs(top() + size()[1] - bottom) <= 1, 'Deck remained under the taskbar')
    assert.deepEqual(size(), original)
    send(hwnd, 0x231, 0, 0)
    assert.ok(setPos(hwnd, null, left + 45, workTop - 15, original[0], bottom - workTop + 50, 0x14))
    send(hwnd, 0x232, 0, 0)
    await until(() => Math.abs(size()[1] - (bottom - workTop)) <= 1, 'Oversized deck was not fitted')
    assert.ok(Math.abs(top() - workTop) <= 1)
    assert.equal(size()[0], original[0])
    console.log('Moves, work-area corrections and restores preserved the exact window size at 125%')
  }

  const account = { id: id(), handle: 'test', name: 'Test', color: '#0000ff', badge: 'T' }
  const state = register(initialState(), account)
  state.prefs.pinSidebar = false
  state.decks[0].columns = [1, 2, 3].map((n) =>
    makeColumn(account, 'lists', { ...defaults, refreshSeconds: 0 }, 'https://x.com/i/lists/34' + n),
  )
  await app.evaluate(({ session }, id) => {
    session.fromPartition('persist:deck-' + id).protocol.handle(
      'https',
      () =>
        new Response('<main data-testid="primaryColumn"><article data-testid="tweet">Post</article></main>', {
          headers: { 'content-type': 'text/html' },
        }),
    )
    globalThis.testDeck.setBounds({ x: 10, y: 10, width: 956, height: 580 })
  }, account.id)
  assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
  await page.reload()
  await page.waitForSelector('.column .web')
  // Both neighboring native pages can round into the middle column.
  const widths = () =>
    app.evaluate(() =>
      globalThis.testDeck.contentView.children
        .filter((h) => h.getVisible())
        .sort((a, b) => a.getBounds().x - b.getBounds().x)
        .map((h) => {
          const view = h.children[0].getBounds()
          const host = h.getBounds()
          const available = Math.min(view.width + view.x, globalThis.testDeck.getContentSize()[0] - host.x)
          return [view.width, -view.x, available - host.width]
        }),
    )
  await until(async () => (await widths()).length === 3, 'Missing native columns')
  const initial = (await widths()).map(([width]) => width)
  for (const index of [1, 0, 2, 1]) {
    await page.keyboard.press('Control+' + (index + 1))
    await until(async () => {
      const views = await widths()
      // Test both internal boundaries and the window's right edge.
      return (
        views.length === 3 &&
        views.every(
          ([width, left, right], i) =>
            width === initial[i] && (i === index ? left >= 2 && right >= 2 : !left && !right),
        )
      )
    }, 'Native pages covered the active outline or changed width')
  }
  console.log('Both edges of the active column stayed exposed without resizing pages')
} finally {
  await app.close()
}
