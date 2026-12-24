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
  const profile = { id: id(), handle: 'alice', name: 'alice', badge: 'a', color: '#3388cc' }
  const state = register(initialState(), profile)
  const column = (kind, url) => makeColumn(profile, kind, { ...defaults, refreshSeconds: 0 }, url)
  const columns = Array.from({ length: 7 }, (_, i) => column('url', queryUrl('s' + i, true)))
  const list = column('lists', 'https://x.com/i/lists/12345')
  state.decks[0].columns = [...columns, list]
  await app.evaluate(({ session }, id) => {
    session
      .fromPartition('persist:deck-' + id)
      .protocol.handle('https', () => new Response('<main></main>', { headers: { 'Content-Type': 'text/html' } }))
  }, profile.id)
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()

  const pages = () =>
    app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .map((wc) => wc.getURL())
        .filter((url) => url.startsWith('https:')),
    )
  const opened = async (term) => (await pages()).some((url) => URL.parse(url)?.searchParams.get('q') === term)
  await until(() => opened('s0'), 'The visible tile did not open')
  await page.waitForTimeout(1500)
  const first = await pages()
  assert.equal(await opened('s6'), false, 'An off-screen tile opened before it was shown')
  assert.ok(!first.some((url) => url.includes('/i/lists/')))
  assert.equal(await page.locator('#web-' + list.id + ' .spinner').count(), 0, 'An unopened tile kept a spinner')

  await page.locator('#web-' + list.id).evaluate((el) => el.scrollIntoView({ inline: 'end' }))
  await until(
    async () => (await pages()).some((url) => url.includes('/i/lists/')),
    'The tile did not open when shown',
  )
  const all = (await pages()).length
  assert.ok(all > first.length)
  // Leaving the window again keeps the page and its reading position.
  await page.locator('#web-' + columns[0].id).evaluate((el) => el.scrollIntoView({ inline: 'start' }))
  await page.waitForTimeout(500)
  assert.ok((await pages()).some((url) => url.includes('/i/lists/')))

  // The title keeps the last known name while the list has no page.
  await app.evaluate(
    ({ BrowserWindow }, signal) => BrowserWindow.getAllWindows()[0].webContents.send('signal', signal),
    { key: list.id, type: 'listName', value: JSON.stringify({ id: '12345', name: '友人' }), profile: profile.id },
  )
  const names = () => page.evaluate(() => localStorage.getItem('list-names'))
  await until(async () => (await names())?.includes('友人'), 'The list name was not kept')
  await page.reload()
  await page.getByText('友人').first().waitFor({ state: 'attached' })
  console.log('Off-screen tiles passed')
} finally {
  await app.close()
}
