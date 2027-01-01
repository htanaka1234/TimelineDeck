import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, queryUrl, register } from '@timelinedeck/core/model'
import { executablePath } from './executable.mjs'
import { paintHiddenWindow, until } from './windows.mjs'

// One empty timeline must not end sharing for the account's other tiles.
const { outputFiles } = await build({
  entryPoints: [path.join(import.meta.dirname, 'shared-page-fixture.jsx')],
  bundle: true,
  write: false,
  define: { 'process.env.NODE_ENV': '"production"' },
})
const html =
  '<!doctype html><body><div id="react-root"></div><script>' +
  outputFiles[0].text.replaceAll('</script', '<\\/script') +
  '</script>'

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
  // Moving tiles waits for frames, which a hidden page would only get once a second.
  await app.evaluate(({ app }) =>
    app.on('web-contents-created', (_, wc) =>
      wc.on('did-finish-load', () => wc.beginFrameSubscription(true, () => {})),
    ),
  )
  const profile = { id: id(), handle: 'alice', name: 'alice', badge: 'a', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.prefs.sharedSpa = true
  const column = (url) => makeColumn(profile, 'url', { ...defaults, refreshSeconds: 0 }, url)
  const list = (n) => 'https://x.com/i/lists/' + n
  state.decks[0].columns = [list(1), list(2), queryUrl('a', true), queryUrl('empty', true)].map(column)
  await app.evaluate(
    ({ session }, [id, html]) =>
      session
        .fromPartition('persist:deck-' + id)
        .protocol.handle('https', () => new Response(html, { headers: { 'Content-Type': 'text/html' } })),
    [profile.id, html],
  )
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()

  const views = () =>
    app.evaluate(({ webContents }) =>
      Promise.all(
        webContents
          .getAllWebContents()
          .filter((wc) => wc.getURL().startsWith('https://x.com/'))
          .map(async (wc) => ({
            id: wc.id,
            url: wc.getURL(),
            tiles: await wc.executeJavaScript('document.querySelectorAll("[data-shared-tile]").length'),
          })),
      ),
    )
  // One page holds the shared tiles. The searches named here have a page each.
  const split = async (tiles, searches) => {
    const all = await views().catch(() => [])
    const single = all.filter((v) => !v.tiles).map((v) => new URL(v.url).searchParams.get('q'))
    return all.some((v) => v.tiles === tiles) && String(single.sort()) === String(searches)
  }
  await until(() => split(3, ['empty']), 'The empty tile did not leave the shared page alone')

  const run = async (code) => {
    const { id } = (await views()).find((v) => v.tiles)
    return app.evaluate(
      ({ webContents }, [id, code]) => webContents.fromId(id).executeJavaScript(code),
      [id, code],
    )
  }
  await run('__mixed.refresh(0)')
  assert.equal(await run('stats.pills'), 1, 'An English notice should be opened')

  // X waits for its root element every frame, without end if the shared page does not supply one.
  // The app hands a post's address to the browser at once, so open and close the post within one script.
  // A real browser would keep the app's output open and stop the test from ending.
  await app.evaluate(({ shell }) => {
    globalThis.external = []
    shell.openExternal = async (url) => void globalThis.external.push(url)
  })
  const answered = await run(`(async () => {
    const check = () => {
      const { frames, layers } = stats
      layersChanged()
      return stats.frames === frames && stats.layers === layers + 1
    }
    const go = async (path, shown) => {
      __history.replace(path)
      for (let i = 0; i < 100 && !!document.querySelector('[data-deck-detail]') !== shown; i++)
        await new Promise((resolve) => setTimeout(resolve))
      if (!!document.querySelector('[data-deck-detail]') !== shown) throw Error('The detail route did not change')
      return check()
    }
    const route = location.pathname + location.search
    const media = Object.assign(document.createElement('div'), { id: 'deck-media' })
    const start = check()
    document.body.append(media)
    const open = await go('/u/status/1', true)
    const closed = await go(route, false)
    media.remove()
    return { start, open, closed }
  })()`)
  assert.deepEqual(answered, { start: true, open: true, closed: true }, 'X keeps requesting frames')
  await until(() => app.evaluate(() => globalThis.external.length), 'The post did not go to the browser')
  assert.deepEqual(await app.evaluate(() => globalThis.external), ['https://x.com/u/status/1'])

  // A header search without results is a normal state, including when it refreshes.
  const empty = 'gql-search-empty2-live'
  assert.equal(await run('__mixed.change(2,"empty2","live")'), empty)
  await until(() => run('settled()'), 'The empty search did not settle')
  for (let i = 0; i < 4; i++) assert.equal(await run('healthy()'), true)
  const loads = await run('stats.loads[' + JSON.stringify(empty) + ']')
  await run('__mixed.refresh(2)')
  assert.equal(await run('stats.loads[' + JSON.stringify(empty) + ']'), loads + 1)
  assert.equal(await run('__mixed.error'), undefined)
  assert.ok(await split(3, ['empty']))

  // Adding another empty tile keeps the lists together, at the same reading position.
  const post = 'cols()[1].querySelectorAll("article")[7].getBoundingClientRect().top'
  await run('cols()[1].scrollTop=2000;void 0')
  const top = await run(post)
  const [deck] = state.decks
  await page.evaluate(
    ([id, change]) => window.deck.change(id, change),
    [deck.id, { type: 'add-column', column: column(queryUrl('empty3', true)), after: deck.columns[0].id }],
  )
  await until(() => split(2, ['empty', 'empty2', 'empty3']), 'Adding an empty tile ended sharing', 40000)
  await until(async () => Math.abs((await run(post)) - top) <= 1, 'The reading position moved')
  console.log('Shared empty timelines passed')
} finally {
  await app.close()
}
