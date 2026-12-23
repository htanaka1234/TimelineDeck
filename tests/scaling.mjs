import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { paintHiddenWindow, panelWindow, until } from './windows.mjs'
import { macPointer, nativeHeldMove } from './mac-pointer.mjs'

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
  await paintHiddenWindow(app, page)
  if (process.platform === 'darwin') {
    // AppKit owns the display scale. Measure it rather than claiming macOS
    // honored a Windows device-scale switch. Use real NSWindow bounds.
    const display = await app.evaluate(({ screen }) => {
      const win = globalThis.testDeck
      const display = screen.getDisplayMatching(win.getBounds())
      win.unmaximize()
      win.setBounds({ x: display.workArea.x + 35, y: display.workArea.y + 31, width: 709, height: 421 })
      win.show()
      return { scale: display.scaleFactor, area: display.workArea }
    })
    await page.waitForSelector('.app:not(.maximized)')
    assert.equal(await page.evaluate(() => window.devicePixelRatio), display.scale)
    const bounds = () => app.evaluate(() => globalThis.testDeck.getBounds())
    for (const dx of [60, 91, 122]) {
      const target = { x: display.area.x + dx, y: display.area.y + 33, width: 709, height: 421 }
      await app.evaluate((_, { x, y }) => globalThis.testDeck.setPosition(x, y), target)
      assert.deepEqual(await bounds(), target)
      await page.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
      await page.waitForSelector('.app.maximized')
      assert.equal(await app.evaluate(() => globalThis.testDeck.isMaximized()), true)
      await page.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
      await page.waitForSelector('.app:not(.maximized)')
      assert.deepEqual(await bounds(), target)
    }
    // The Dock may change size when the app joins it. Test the actual work
    // area at the end of each drag, not a stale rectangle from app startup.
    const geometry = () =>
      app.evaluate(({ screen }) => {
        const actual = globalThis.testDeck.getBounds()
        return { actual, area: screen.getDisplayMatching(actual).workArea }
      })
    for (const edge of ['top', 'bottom', 'oversize']) {
      const { area } = await geometry()
      const target = {
        x: area.x + 45,
        y: edge === 'bottom' ? area.y + area.height - 421 + 25 : area.y - 25,
        width: 709,
        height: edge === 'oversize' ? area.height + 50 : 421,
      }
      await app.evaluate((_, target) => {
        const win = globalThis.testDeck
        win.setBounds(target)
        // Programmatic placement need not send AppKit's move notification.
        win.emit('move')
      }, target)
      await until(async () => {
        const { actual, area } = await geometry()
        const expectedY = edge === 'bottom' ? area.y + area.height - 421 : area.y
        const expectedHeight = edge === 'oversize' ? area.height : 421
        return (
          actual.x === target.x &&
          actual.y === expectedY &&
          actual.width === target.width &&
          actual.height === expectedHeight
        )
      }, 'Deck did not fit the macOS work area: ' + edge).catch(async (error) => {
        console.error('Work-area diagnostics', { edge, target, ...(await geometry()) })
        throw error
      })
    }
    const pointer = macPointer(dir)
    if (pointer) await nativeHeldMove(pointer, app, await app.browserWindow(page), 'Deck')
    await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 0 }))
    const settings = await panelWindow(app, 'settings')
    const panel = await app.browserWindow(settings)
    await panel.evaluate((win) => win.show())
    const panelBounds = await app.evaluate(
      ({ screen, BrowserWindow }, id) => {
        const win = BrowserWindow.fromId(id)
        const before = win.getBounds()
        const { workArea } = screen.getDisplayMatching(before)
        const y = workArea.y + workArea.height - before.height
        win.setPosition(before.x, y + 25)
        win.emit('move')
        return { target: { ...before, y }, displaced: win.getBounds() }
      },
      await panel.evaluate((win) => win.id),
    )
    assert.equal(panelBounds.displaced.y - panelBounds.target.y, 25)
    await until(
      async () => (await panel.evaluate((win) => win.getBounds())).y === panelBounds.target.y,
      'Settings window did not fit the macOS work area',
    )
    if (pointer) await nativeHeldMove(pointer, app, panel, 'Settings')
    await Promise.all([settings.waitForEvent('close'), panel.evaluate((win) => win.close())])
    console.log(
      'Native moves, deck/settings work-area corrections and restores passed at macOS display scale',
      display.scale,
    )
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
    const setPos = user.func(
      'int SetWindowPos(void *hwnd, void *after, int x, int y, int w, int h, uint32_t flags)',
    )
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
      await page.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
      await page.waitForSelector('.app.maximized')
      assert.ok(zoomed(hwnd))
      await page.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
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
  state.decks[0].pinSidebar = false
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
    const win = globalThis.testDeck
    if (process.platform === 'darwin') {
      if (win.isMaximized()) win.unmaximize()
      win.setPosition(10, 60)
      win.setContentSize(956, 580)
      win.focus()
    } else {
      // Restore the hidden, unpaused --test-deck state after measuring the HWND.
      // Layout checks must not depend on Windows granting foreground activation.
      win.hide()
      win.setBounds({ x: 10, y: 10, width: 956, height: 580 })
      win.emit('show')
    }
  }, account.id)
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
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
  const checkEdges = async (minimum) => {
    // Zoom updates the DOM before the new layout reaches the native views.
    // Keep this baseline fixed across every selection change.
    const initial = await page.locator('.column .web').evaluateAll((tiles) =>
      tiles.map((tile) => {
        const { left, right } = tile.getBoundingClientRect()
        return Math.round(right) - Math.round(left)
      }),
    )
    assert.equal(initial.length, 3)
    await until(async () => {
      const views = await widths()
      return views.length === initial.length && views.every(([width], i) => width === initial[i])
    }, 'Native column widths did not reach the rendered layout')
    for (const index of [1, 0, 2, 1]) {
      await page.keyboard.press('Control+' + (index + 1))
      await until(async () => {
        const views = await widths()
        // Test both internal boundaries and the window's right edge.
        return (
          views.length === 3 &&
          views.every(
            ([width, left, right], i) =>
              width === initial[i] && (i === index ? left >= minimum && right >= minimum : !left && !right),
          )
        )
      }, 'Native pages covered the active outline or changed width').catch(async (error) => {
        console.error('Edge diagnostics', { index, minimum, initial, actual: await widths() })
        throw error
      })
    }
    console.log('Both edges of the active column stayed exposed without resizing pages')
  }
  const scale = await page.evaluate(() => window.devicePixelRatio)
  await page.waitForSelector('.surface:not([data-guarded])')
  await checkEdges(Number.isInteger(scale) ? 1 : 2)
  if (process.platform === 'darwin') {
    // Use a second real, test-owned AppKit window. A background deck must
    // suppress its active outline and tile numbers, then recover on focus.
    await page.keyboard.down('Control')
    await page.locator('.tile-number').first().waitFor()
    try {
      await app.evaluate(({ BrowserWindow }) => {
        const peer = new BrowserWindow({ width: 300, height: 220, show: false })
        globalThis.focusPeer = peer
        peer.show()
        peer.focus()
      })
      await page.waitForSelector('.surface[data-guarded]')
      await page.locator('.tile-number').first().waitFor({ state: 'detached' })
      await until(async () => {
        const views = await widths()
        return views.length === 3 && views.every(([, left, right]) => !left && !right)
      }, 'Background deck still outlined a tile')
    } finally {
      await app.evaluate(() => {
        globalThis.focusPeer?.destroy()
        globalThis.testDeck.focus()
      })
      await page.keyboard.up('Control')
    }
    await page.waitForSelector('.surface:not([data-guarded])')
    await checkEdges(Number.isInteger(scale) ? 1 : 2)
    // Exercise the same fractional CSS-pixel path in addition to native scale.
    // Renderer zoom is not a claim about the Mac's physical monitor DPI.
    const targetWidth = await app.evaluate(({ screen }) => {
      const win = globalThis.testDeck
      const bounds = win.getBounds()
      const { workArea } = screen.getDisplayMatching(bounds)
      const [width, height] = win.getContentSize()
      // The native work-area test above deliberately oversizes the window.
      // This zoom test instead starts settled inside the display, including
      // the frame. Otherwise the async fit can change its baseline widths.
      win.setBounds({
        x: workArea.x + 4,
        y: workArea.y + 4,
        width: Math.min(1200 + bounds.width - width, workArea.width - 8),
        height: Math.min(720 + bounds.height - height, workArea.height - 8),
      })
      win.webContents.setZoomFactor(1.25)
      return win.getContentSize()[0] / 1.25
    })
    await page.waitForFunction(
      ({ scale, targetWidth }) =>
        Math.abs(window.devicePixelRatio - scale * 1.25) < 0.001 && Math.abs(innerWidth - targetWidth) <= 1,
      { scale, targetWidth },
    )
    await page.waitForSelector('.surface[data-fractional-scale]:not([data-guarded])')
    await checkEdges(2)
    console.log('Fractional active edges passed at 125% renderer zoom')
  }
} finally {
  await app.close()
}
