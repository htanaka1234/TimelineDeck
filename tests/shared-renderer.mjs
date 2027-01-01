import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, queryUrl, register } from '@timelinedeck/core/model'
import { executablePath } from './executable.mjs'
import { paintHiddenWindow, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-windows-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--test-tray', '--user-data-dir=' + dir],
  env,
})
try {
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  const profiles = ['alice', 'bob'].map((handle) => ({
    id: id(),
    handle,
    name: handle,
    badge: handle[0],
    color: '#3388cc',
  }))
  const state = profiles.reduce(register, initialState())
  const column = (profile, term) =>
    makeColumn(profile, 'url', { ...defaults, refreshSeconds: 60 }, queryUrl(term, true))
  const [alice, bob] = profiles
  state.decks[0].columns = [column(alice, 'a1'), column(alice, 'a2'), column(bob, 'b1')]
  await app.evaluate(
    ({ session }, ids) => {
      for (const id of ids)
        session
          .fromPartition('persist:deck-' + id)
          .protocol.handle(
            'https',
            () => new Response('<main></main>', { headers: { 'Content-Type': 'text/html' } }),
          )
    },
    profiles.map(({ id }) => id),
  )
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()

  const pids = () =>
    app.evaluate(({ webContents }) =>
      Object.fromEntries(
        webContents
          .getAllWebContents()
          .filter((wc) => !wc.isCrashed())
          .map((wc) => [URL.parse(wc.getURL())?.searchParams.get('q') ?? 'shell', wc.getOSProcessId()]),
      ),
    )
  const loaded = async () => {
    const all = await pids()
    return all.a1 && all.a2 && all.b1
  }
  await until(loaded, 'Tiles did not load')
  const before = await pids()
  assert.equal(before.a1, before.a2, 'Tiles of one account should share a renderer')
  assert.notEqual(before.a1, before.b1, 'Accounts must not share a renderer')
  assert.ok(![before.a1, before.b1].includes(before.shell), 'X must not share the app renderer')

  // The tiles loaded at different times, yet their countdowns move together.
  const offsets = await app.evaluate(async ({ webContents }) => {
    const ticks = {}
    for (const wc of webContents.getAllWebContents()) {
      const term = URL.parse(wc.getURL())?.searchParams.get('q')
      if (term)
        wc.on('ipc-message', (_, channel, type) => {
          if (channel === 'guest' && type === 'refresh-tick') (ticks[term] ??= []).push(Date.now() % 1000)
        })
    }
    await new Promise((resolve) => setTimeout(resolve, 5500))
    return ticks
  })
  for (const term of ['a1', 'a2', 'b1']) {
    const late = offsets[term]?.sort((a, b) => a - b)
    assert.ok(late?.length >= 4 && late.length <= 7, term + ' should tick once a second: ' + late)
    assert.ok(late[late.length >> 1] < 300, term + ' should tick on whole seconds: ' + late)
  }

  // Losing the shared renderer stops every tile in it, and each one can be reloaded.
  const [a1, a2, b1] = state.decks[0].columns.map((col) =>
    page.locator('#web-' + col.id).getByRole('button', { name: '再試行' }),
  )
  await app.evaluate(({ webContents }, pid) => {
    webContents
      .getAllWebContents()
      .find((wc) => wc.getOSProcessId() === pid)
      .forcefullyCrashRenderer()
  }, before.a1)
  await a1.waitFor()
  await a2.waitFor()
  assert.equal(await b1.count(), 0)
  for (const error of [a1, a2]) {
    await error.click()
    await error.waitFor({ state: 'detached' })
  }
  await until(loaded, 'Tiles did not recover')
  const after = await pids()
  assert.equal(after.a1, after.a2)
  assert.notEqual(after.a1, before.a1)
  assert.equal(after.b1, before.b1)
  console.log('Shared renderer passed')
} finally {
  await app.close()
}
