import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, queryUrl, register } from '@timelinedeck/core/model'
import { executablePath } from './executable.mjs'
import { closingWindow, paintHiddenWindow, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-windows-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  chromiumSandbox: process.platform === 'linux',
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--test-tray', '--user-data-dir=' + dir],
  env,
})
try {
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  const profile = { id: id(), handle: 'sample', name: 'Sample', badge: 'S', color: '#3388cc' }
  const state = register(initialState(), profile)
  const columns = (prefix, count) =>
    Array.from({ length: count }, (_, i) =>
      makeColumn(profile, 'url', { ...defaults, width: 300, refreshSeconds: 0 }, queryUrl(prefix + (i + 1), true)),
    )
  const left = state.decks[0]
  left.columns = columns('a', 6)
  // Stack the tiles in pairs to fit the window. An off-screen tile waits to be shown.
  for (const [i, column] of left.columns.entries()) column.stack = left.columns[i - (i % 2)].id
  const right = { ...left, id: id(), title: 'B', columns: columns('b', 3) }
  state.decks.push(right)
  await app.evaluate(({ session, app }, id) => {
    const ses = session.fromPartition('persist:deck-' + id)
    globalThis.started = []
    globalThis.release = new Map()
    app.on('web-contents-created', (_, wc) => {
      if (wc.session !== ses) return
      wc.on('did-start-navigation', (_, url) => {
        const term = new URL(url).searchParams.get('q')
        if (term) globalThis.started.push(term)
      })
    })
    ses.protocol.handle('https', (req) => {
      const term = new URL(req.url).searchParams.get('q')
      if (!term) return new Response('')
      if (globalThis.recovered === term) {
        return new Response(
          `<main></main><script>
            if (innerWidth && innerHeight) {
              document.querySelector('main').innerHTML = '<article>Recovered</article>'
              document.title = 'Recovered'
            }
          </script>`,
          { headers: { 'Content-Type': 'text/html' } },
        )
      }
      return new Promise((resolve) =>
        globalThis.release.set(term, () =>
          resolve(
            new Response('<main></main>', {
              headers: { 'Content-Type': 'text/html' },
            }),
          ),
        ),
      )
    })
  }, profile.id)
  const starts = () => app.evaluate(() => globalThis.started)
  const release = async (term) => {
    await until(() => app.evaluate((_, q) => globalThis.release.has(q), term), 'Missing request ' + term)
    await app.evaluate((_, q) => globalThis.release.get(q)(), term)
  }
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()
  await until(async () => (await starts()).length >= 4, 'Missing initial loads')
  const opened = app.waitForEvent('window')
  await page.evaluate((id) => window.deck.capabilities.desktop.openDeck(id), right.id)
  const other = await opened
  await other.locator('#web-' + right.columns[2].id).waitFor()
  const focus = async (p) =>
    (await app.browserWindow(p)).evaluate((win) => {
      win.emit('focus')
    })
  await focus(other)
  const expected = ['a1', 'a2', 'a3', 'a4']
  assert.deepEqual(await starts(), expected)
  const advance = async (done, next) => {
    await release(done)
    expected.push(next)
    await until(async () => (await starts()).length >= expected.length, 'Missing load ' + next)
    assert.deepEqual(await starts(), expected)
  }
  const spinner = page.locator('#web-' + left.columns[1].id + ' .spinner')
  await spinner.waitFor({ state: 'attached' })
  await advance('a2', 'b1')
  await spinner.waitFor({ state: 'detached' })
  assert.equal(await page.locator('#web-' + left.columns[0].id + ' .spinner').count(), 1)
  await focus(page)
  await advance('a3', 'a5')
  await other.evaluate((id) => window.deck.change(id.deck, { type: 'remove-column', id: id.key }), {
    deck: right.id,
    key: right.columns[1].id,
  })
  await other.locator('#web-' + right.columns[1].id).waitFor({ state: 'detached' })
  await focus(other)
  await advance('a1', 'b3')
  await (await app.browserWindow(other)).evaluate((win) => win.close())
  expected.push('a6')
  await until(async () => (await starts()).length >= expected.length, 'Closed window held its slots')
  assert.deepEqual(await starts(), expected)
  await page.evaluate((id) => window.deck.capabilities.desktop.openDeck(id), right.id)
  expected.push('b1')
  await until(async () => (await starts()).length >= expected.length, 'Restored deck did not load')
  assert.deepEqual(await starts(), expected)
  await advance('a4', 'b3')
  // Three other requests are still held. Retry a fourth before it receives headers.
  const retry = () => page.evaluate((key) => window.deck.command(key, 'reload'), left.columns[4].id)
  await app.evaluate(() => (globalThis.recovered = 'a5'))
  await retry()
  const readers = () =>
    app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .filter((wc) => wc.getURL().includes('q=a5') && !wc.isLoading())
        .map((wc) => [wc.id, wc.getTitle()]),
    )
  await until(async () => (await readers()).some(([, text]) => text === 'Recovered'), 'Stalled tile did not retry')
  const [[first]] = await readers()
  // A virtualized timeline won't create its first post in a zero-size viewport.
  await retry()
  await until(async () => {
    const panes = await readers()
    return panes.length === 1 && panes[0][0] !== first && panes[0][1] === 'Recovered'
  }, 'Reload did not replace the page')
  await app.evaluate(() => (globalThis.recovered = undefined))
  await closingWindow(
    page,
    page.evaluate(() => {
      void window.deck.capabilities.desktop.tools('close-window')
    }),
  )
  await until(() => app.windows().length === 0, 'Deck group did not close')
  await app.evaluate(({ app }) => {
    globalThis.started = []
    globalThis.release.clear()
    app.emit('second-instance')
  })
  await until(async () => (await starts()).length >= 4, 'Restored group did not load')
  assert.deepEqual(await starts(), ['b1', 'b3', 'a1', 'a2'])
  // Replacing a held request gives the waiting tiles a turn first.
  await app.evaluate(() => (globalThis.recovered = 'a3'))
  for (const win of app.windows()) {
    const tile = win.locator('#col-' + left.columns[0].id)
    if (await tile.count()) await tile.evaluate((el) => window.deck.command(el.id.slice(4), 'reload'))
  }
  await until(async () => (await starts()).length >= 6, 'Retry starved the queued tiles')
  assert.deepEqual((await starts()).slice(4), ['a3', 'a4'])
  console.log('Four timeline slots shared across decks, live focus priority and queued tile removal passed')
} finally {
  await app.close()
}
