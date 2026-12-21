import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { until } from '../../windows.mjs'

const bob = { id: id(), name: 'Bob', handle: 'bob', badge: 'B', color: '#336699' }
const state = register(initialState(), bob)
const column = makeColumn(bob, 'home', { ...defaults, refreshSeconds: 0 })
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
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await app.evaluate(
    async ({ session, BrowserWindow }, { id, url, html }) => {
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
      await ses.cookies.set({ url, name: 'testAccount', value: 'bob', path: '/', secure: true, sameSite: 'lax' })
    },
    { id: bob.id, url: column.url, html },
  )
  assert.ok(
    await page.evaluate(
      ([deck, column]) => window.deck.change(deck, { type: 'add-column', column }),
      [state.active, column],
    ),
  )
  const samples = []
  let origin = 0
  for (let i = 0; i <= 50; i++) {
    if (i)
      await app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL() === url)
            .reload(),
        column.url,
      )
    await until(
      async () => {
        const row = await app.evaluate(({ webContents }, url) => {
          const guest = webContents.getAllWebContents().find((w) => w.getURL() === url)
          if (!guest || guest.isLoading()) return
          return guest.executeJavaScript(`({
            origin: performance.timeOrigin,
            ms: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
            account: document.body.dataset.account,
            visible: document.visibilityState === 'visible'
          })`)
        }, column.url)
        if (!row || row.origin === origin || !row.ms) return false
        assert.equal(row.account, 'bob')
        assert.ok(row.visible)
        origin = row.origin
        if (i) samples.push(row.ms)
        return true
      },
      'Missing visible authenticated page paint on navigation ' + i,
      12000,
      15,
    )
  }
  const p95 = samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]
  console.log(JSON.stringify({ type: 'account-fcp', target: 'electron', samples, p95 }))
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
