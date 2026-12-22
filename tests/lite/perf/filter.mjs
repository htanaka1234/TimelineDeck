import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { until } from '../../windows.mjs'

const bob = { id: id(), name: 'Bob', handle: 'bob', badge: 'B', color: '#336699' }
const state = register(initialState(), bob)
const column = makeColumn(bob, 'home', { ...defaults, refreshSeconds: 0 })
column.filter = { regions: [], languages: ['ja'], showRegion: false }
const html = await readFile(new URL('./filter.html', import.meta.url), 'utf8')
const dir = await mkdtemp(resolve('.test-lite-perf-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
let app
try {
  await writeFile(resolve(dir, 'deck.json'), JSON.stringify(state))
  app = await _electron.launch({
    args: ['.', '--test-deck', '--test-native-visibility', '--user-data-dir=' + dir],
    env,
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await app.evaluate(
    ({ session, BrowserWindow }, { id, url, html }) => {
      const deck = BrowserWindow.getAllWindows()[0]
      deck.setContentSize(1280, 680)
      deck.setAlwaysOnTop(true)
      deck.show()
      const ses = session.fromPartition('persist:deck-' + id)
      ses.protocol.handle('https', (request) =>
        request.url === url
          ? new Response(html, {
              headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
            })
          : new Response('', { status: 404 }),
      )
    },
    { id: bob.id, url: column.url, html },
  )
  assert.ok(
    await page.evaluate(
      ([deck, column]) => window.deck.change(deck, { type: 'add-column', column }),
      [state.active, column],
    ),
  )
  let result
  await until(
    async () => {
      result = await app.evaluate(({ webContents }, url) => {
        const guest = webContents.getAllWebContents().find((w) => w.getURL() === url)
        if (!guest || guest.isLoading()) return
        return guest.executeJavaScript('window.filterResult ?? (window.started ||= window.runFilter?.())')
      }, column.url)
      return typeof result === 'object' && result !== null
    },
    'Missing filter benchmark result',
    30000,
    100,
  )
  assert.ifError(result.error)
  assert.equal(result.samples.length, 50)
  console.log(JSON.stringify({ type: 'filter', target: 'electron', ...result }))
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
