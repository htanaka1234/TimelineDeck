import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { initialState, makeWebTile } from '@timelinedeck/core/model'
import { until } from '../../windows.mjs'

const add = process.argv.includes('--add')
const state = initialState()
state.decks[0].columns = []
const html = '<!doctype html><meta charset="utf-8"><body style="background:red">RED</body>'
let requests = 0
const server = createServer((req, res) => {
  if (req.url !== '/red') return res.writeHead(404).end()
  requests++
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(html)
})
const dir = await mkdtemp(resolve('.test-lite-perf-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
let app
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/red'
  await writeFile(resolve(dir, 'deck.json'), JSON.stringify(state))
  app = await _electron.launch({
    args: ['.', '--test-deck', '--test-native-visibility', '--user-data-dir=' + dir],
    env,
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await (
    await app.browserWindow(page)
  ).evaluate((win) => {
    win.setContentSize(1280, 680)
    win.setAlwaysOnTop(true)
    win.show()
  })
  const samples = []
  let origin = 0
  let size
  for (let i = 0; i <= 50; i++) {
    let start
    let column
    if (add || !i) {
      column = makeWebTile(350, url, '', 0)
      start = await page.evaluate(
        async ([deck, column]) => {
          const start = performance.timeOrigin + performance.now()
          if (!(await window.deck.change(deck, { type: 'add-column', column }))) throw Error('Web tile rejected')
          return start
        },
        [state.active, column],
      )
    } else
      await app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL() === url)
            .reload(),
        url,
      )
    await until(
      async () => {
        const row = await app.evaluate(({ webContents }, url) => {
          const guest = webContents.getAllWebContents().find((w) => w.getURL() === url)
          if (!guest || guest.isLoading()) return
          return guest.executeJavaScript(`({
          origin: performance.timeOrigin,
          ms: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
          visible: !document.hidden && document.body.textContent === 'RED' &&
            getComputedStyle(document.body).backgroundColor === 'rgb(255, 0, 0)',
          size: [innerWidth,innerHeight,devicePixelRatio]
        })`)
        }, url)
        if (!row || row.origin === origin || !row.ms) return false
        assert.ok(row.visible)
        origin = row.origin
        if (i) {
          assert.deepEqual(row.size, size)
          const elapsed = add ? row.origin + row.ms - start : row.ms
          assert.ok(elapsed > 0)
          samples.push(elapsed)
        } else size = row.size
        return true
      },
      'Missing Web tile paint ' + i,
      12000,
      15,
    )
    if (add) {
      assert.ok(
        await page.evaluate(
          ([deck, id]) => window.deck.change(deck, { type: 'remove-column', id }),
          [state.active, column.id],
        ),
      )
      await until(
        async () =>
          (await page.locator('.column').count()) === 0 &&
          (await app.evaluate(
            ({ webContents }, url) => !webContents.getAllWebContents().some((w) => w.getURL() === url),
            url,
          )),
        'Web tile not removed ' + i,
        12000,
        15,
      )
    }
  }
  assert.equal(requests, 51)
  console.log(
    JSON.stringify({
      type: add ? 'web-add-fcp' : 'web-fcp',
      target: 'electron',
      size,
      requests,
      samples,
      p95: samples.toSorted((a, b) => a - b)[47],
    }),
  )
} finally {
  await app?.close()
  server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
