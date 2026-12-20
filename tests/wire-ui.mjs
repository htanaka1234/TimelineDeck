import { until } from './windows.mjs'
// Run the built React UI in a window with no Electron preload.
import { _electron } from 'playwright-core'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { initialState, makeWebTile } from '@timelinedeck/core/model'
import { applyChange } from '@timelinedeck/core/workspace'

const dir = await mkdtemp(path.resolve('.test-wire-'))
const app = await _electron.launch({ args: ['.', '--test-deck', '--disable-gpu', '--user-data-dir=' + dir] })
try {
  await app.firstWindow()
  const ready = app.waitForEvent('window')
  await app.evaluate(async ({ BrowserWindow }) => {
    const win = new BrowserWindow({ show: false, width: 1200, webPreferences: { backgroundThrottling: false } })
    await win.loadURL('data:text/html,<title>Wire fixture</title>')
  })
  const page = await ready
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  let state = initialState()
  const tile = makeWebTile(350, '', '', 60)
  state.decks[0].columns.push(tile)
  let revision = 1
  let layout
  let web = false
  const commands = []
  const snapshot = () => ({ state, revision, open: [state.active] })
  await page.exposeFunction('sendText', async (text) => {
    const { v, id, kind, method, params, name, payload } = JSON.parse(text)
    assert.equal(v, 1)
    if (!page.url().startsWith('file:')) return
    if (kind === 'event') {
      if (name === 'command') commands.push(payload)
      if (name === 'sync') layout = payload.layout
      return
    }
    const send = (msg) => page.evaluate((text) => window.receiveText(text), JSON.stringify({ v: 1, ...msg }))
    let result = null
    if (method === 'hello') result = { v: 1, capabilities: web ? ['web'] : [] }
    else if (method === 'boot')
      result = {
        ...snapshot(),
        info: { version: '1', arch: 'test', english: true, dark: false, runtime: { name: 'Test', version: '1' } },
        limits: [],
        idle: false,
        avatars: {},
      }
    else if (method === 'change') {
      for (const key of params.clear) params.change.patch[key] = undefined
      state = applyChange(state, params.deck, params.change)
      revision++
      result = snapshot()
      await send({ kind: 'event', name: 'snapshot', payload: result })
    } else if (method === 'panel') await send({ kind: 'event', name: 'panel', payload: params.panel })
    else throw Error(method)
    await send({ kind: 'response', id, result })
  })
  const bundle = await build({
    entryPoints: ['@timelinedeck/core/wire-deck'],
    format: 'iife',
    globalName: 'deckWire',
    bundle: true,
    write: false,
  })
  function start() {
    if (location.protocol !== 'file:') return
    const connected = deckWire
      .connectDeck({
        send: (text) => window.sendText(text),
        subscribe(fn) {
          window.receiveText = fn
          return () => delete window.receiveText
        },
      })
      .then(({ client, close }) => {
        window.deck = client
        window.addEventListener('pagehide', close)
        return client
      })
    window.deck = { boot: () => connected.then((client) => client.boot()) }
  }
  await page.addInitScript({ content: bundle.outputFiles[0].text + ';(' + start.toString() + ')()' })
  await page.goto(pathToFileURL(path.resolve('dist/index.html')).href)
  await page.locator('.app').waitFor({ timeout: 4000 })
  await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 0 }))
  await page.locator('.settings-body').waitFor({ timeout: 4000 })
  assert.equal(await page.getByText('Extensions', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await page.locator('.settings-body').waitFor({ state: 'detached', timeout: 4000 })
  await page.evaluate(
    ({ deck, id }) => window.deck.change(deck, { type: 'edit-column', id, patch: { width: 355 } }),
    { deck: state.active, id: tile.id },
  )
  await page.reload()
  await page.locator('.app').waitFor({ timeout: 6000 })
  assert.equal(state.decks[0].columns.find((c) => c.id === tile.id).width, 355)
  assert.ok(layout && !layout.mounts.some((m) => m.key === tile.id))
  await page.keyboard.press('Control+5')
  await page.keyboard.press('F5')
  await page.evaluate(() => window.deck.boot())
  assert.ok(!commands.some((command) => command.key === tile.id))
  web = true
  await page.reload()
  await until(() => layout?.mounts.some((m) => m.key === tile.id), 'Supported web tile was not restored')
  await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 0 }))
  await page.locator('.settings-body').waitFor({ timeout: 4000 })
  await until(() => layout?.mounts.length === 0, 'Native tile remained above inline settings')
  await page.keyboard.press('Escape')
  await until(() => layout?.mounts.some((m) => m.key === tile.id), 'Closing inline settings lost the tile')
  assert.deepEqual(errors, [])
  console.log('JSON deck opened settings, retained edits and skipped unsupported web mounts')
} finally {
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
