import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { until } from '../../windows.mjs'

const bob = { id: id(), name: 'Bob', handle: 'bob', badge: 'B', color: '#336699' }
const state = register(initialState(), bob)
state.decks.push({ id: id(), title: 'Second', primary: bob.id, columns: [] })
const make = (kind) => makeColumn(bob, kind, { ...defaults, refreshSeconds: 0 })
const tile = make('home')
const html = await readFile(new URL('./account.html', import.meta.url), 'utf8')
const dir = await mkdtemp(resolve('.test-lite-perf-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
let app
try {
  await writeFile(resolve(dir, 'deck.json'), JSON.stringify(state))
  app = await _electron.launch({
    args: ['.', '--test-deck', '--test-native-visibility', '--user-data-dir=' + dir],
    env,
  })
  const left = await app.firstWindow()
  await left.waitForSelector('.app')
  await app.evaluate(
    ({ session }, { id, html }) => {
      session.fromPartition('persist:deck-' + id).protocol.handle(
        'https',
        () =>
          new Response(html, {
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
          }),
      )
    },
    { id: bob.id, html },
  )
  const opened = app.waitForEvent('window', { timeout: 5000 })
  await left.evaluate((id) => window.deck.capabilities.desktop.openDeck(id), state.decks[1].id)
  const pages = [left, await opened]
  const bounds = []
  for (const [i, page] of pages.entries()) {
    await page.waitForSelector('.app', { timeout: 5000 })
    bounds.push(
      await (
        await app.browserWindow(page)
      ).evaluate((win, i) => {
        win.setBounds({ x: i * 760, y: 0, width: i ? 840 : 760, height: 600 })
        win.setAlwaysOnTop(true)
        win.show()
        return win.getContentBounds()
      }, i),
    )
    for (const column of i ? [make('bookmarks')] : [make('bookmarks'), tile]) {
      assert.ok(
        await page.evaluate(
          ([deck, column]) => window.deck.change(deck, { type: 'add-column', column }),
          [state.decks[i].id, column],
        ),
      )
    }
  }
  const guest = (code) =>
    app.evaluate(
      ({ webContents }, [url, code]) => {
        const w = webContents.getAllWebContents().find((w) => w.getURL() === url)
        if (w && !w.isLoading()) return w.executeJavaScript(code)
      },
      [tile.url, code],
    )
  await until(() => guest('!!document.body.dataset.account && !document.hidden'), 'Home not visible')
  const origin = await guest('performance.timeOrigin')
  const samples = []
  const sizes = []
  for (let n = 0; n <= 50; n++) {
    const from = n % 2
    const to = 1 - from
    const { x, y } = bounds[to]
    await guest(`window.painted = null
      window.onresize = () => requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!document.hidden && !window.painted)
          window.painted = {at: performance.timeOrigin+performance.now(),width: innerWidth,height: innerHeight,origin:performance.timeOrigin,dpr:devicePixelRatio}
      })); true`)
    const start = await pages[from].evaluate(
      async ({ deck, tile, x, y }) => {
        const drag = window.deck.capabilities.tileDrag
        drag.dragTile(deck, { tile, x, y })
        await new Promise(requestAnimationFrame)
        const start = performance.timeOrigin + performance.now()
        if (!(await drag.dropTile(deck, tile, { x, y, title: 'Home' }))) throw Error('Drop rejected')
        return start
      },
      { deck: state.decks[from].id, tile: tile.id, x: x + 100, y: y + 280 },
    )
    let end
    await until(async () => (end = await guest('window.painted')), 'Missing target paint ' + n, 3000, 15)
    assert.equal(end.origin, origin)
    assert.ok(end.at > start)
    const size = [end.width, end.height, end.dpr]
    if (sizes[to]) assert.deepEqual(size, sizes[to])
    sizes[to] = size
    if (n) samples.push(end.at - start)
  }
  assert.notEqual(sizes[0][0], sizes[1][0])
  console.log(JSON.stringify({ bounds, sizes, samples, p95: samples.toSorted((a, b) => a - b)[47] }))
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
