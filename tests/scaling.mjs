import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { paintHiddenWindow, until } from './windows.mjs'

if (process.platform !== 'win32') process.exit(0)

const dir = await mkdtemp(path.resolve('.test-windows-'))
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/TimelineDeck-win32-x64/TimelineDeck.exe')
  : undefined
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [
    ...(executablePath ? [] : ['.']),
    '--test-deck',
    '--user-data-dir=' + dir,
    '--force-device-scale-factor=1.25',
  ],
  env,
})
try {
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await paintHiddenWindow(app, page)
  assert.equal(await page.evaluate(() => window.devicePixelRatio), 1.25)

  // Measure the actual HWND. getBounds itself can differ by one DIP as the
  // window moves even when Windows has preserved its exact size.
  const { default: koffi } = await import('koffi')
  const rect = koffi.load('user32.dll').func('int GetWindowRect(void *hwnd, _Out_ int32_t *rect)')
  const hwnd = BigInt(
    await app.evaluate(() => {
      const win = globalThis.testDeck
      win.setBounds({ x: 35, y: 31, width: 709, height: 577 })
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
  for (const x of [60, 90, 120]) {
    if (x !== 60) {
      await page.evaluate(() => window.deck.tools('maximize'))
      await page.waitForSelector('.app.maximized')
    }
    await page.evaluate((x) => {
      // A burst of position changes must not accumulate rounding errors.
      // Only the last point reaches the destination checked below.
      for (let i = 0; i < 480; i++) window.deck.dragCaption(x + 177 + (i % 20), 60 + (i % 16), 0.25, 22)
      window.deck.dragCaption(x + 200, 83, 0.25, 22)
    }, x)
    await until(
      () =>
        app.evaluate((_, left) => {
          const win = globalThis.testDeck
          return !win.isMaximized() && Math.abs(win.getBounds().x - left) <= 1
        }, x + 23),
      'Caption drag did not reach its destination',
    )
    assert.deepEqual(size(), original)
  }
  console.log('Caption drags and repeated restores preserved the exact window size at 125%')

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
  console.log('Both edges of the active column stayed exposed at 125% without resizing pages')
} finally {
  await app.close()
}
