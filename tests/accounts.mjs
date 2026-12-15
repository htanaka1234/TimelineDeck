import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { paintHiddenWindow, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-accounts-'))
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/TimelineDeck-win32-x64/TimelineDeck.exe')
  : undefined
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const [a, b, c] = ['alice', 'bob', 'carol'].map((handle) => ({
  id: id(),
  handle,
  name: handle,
  badge: handle[0],
  color: '#336699',
}))
const state = register(register(initialState(), a), b)
const other = id()
state.decks.push({ id: other, primary: b.id, title: 'Other', columns: [] })
await writeFile(path.join(dir, 'deck.json'), JSON.stringify(state))
const extension = path.join(dir, 'extensions', 'fixture')
await mkdir(extension, { recursive: true })
await writeFile(
  path.join(extension, 'manifest.json'),
  JSON.stringify({
    manifest_version: 3,
    name: 'Local fixture',
    version: '1.0.0',
    content_scripts: [{ matches: ['https://example.invalid/*'], js: ['fixture.js'] }],
  }),
)
await writeFile(path.join(extension, 'fixture.js'), 'document.title = "fixture"')

async function run(test) {
  const app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
    env,
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.app', { state: 'attached' })
    const change = (change) =>
      page.evaluate(([deck, edit]) => window.deck.change(deck, edit), [state.active, change])
    const addon = async (action, profile, value) => {
      const list = await page.evaluate((cmd) => window.deck.extensions(cmd), {
        action,
        profile,
        value,
        key: 'fixture',
      })
      assert.equal(list.length, 1)
      assert.equal(list[0].error, undefined)
      return list[0]
    }
    const sessions = () =>
      app.evaluate(
        async ({ session }, ids) =>
          Promise.all(
            ids.map(async (id) => {
              const ses = session.fromPartition('persist:deck-' + id)
              const loaded = ses.extensions.getAllExtensions().some((ext) => ext.name === 'Local fixture')
              const cookies = await ses.cookies.get({ name: 'fixture' })
              return { loaded, cookie: cookies[0]?.value }
            }),
          ),
        [a.id, b.id, c.id],
      )
    await test({ app, page, change, addon, sessions })
  } finally {
    await app.close()
  }
}

await run(async ({ app, page, change, addon, sessions }) => {
  assert.equal((await addon('list')).defaultOn, true)
  assert.equal(
    await page.evaluate(([deck, id]) => window.deck.change(deck, { type: 'remove-profile', id }), [other, a.id]),
    false,
  )
  await addon('default', undefined, false)
  assert.ok(await change({ type: 'register', profile: c }))
  assert.equal((await addon('list')).defaultOn, false)
  assert.deepEqual(
    (await sessions()).map((s) => s.loaded),
    [true, true, false],
  )
  await addon('toggle', b.id, false)
  await addon('toggle', c.id, true)
  assert.deepEqual(
    (await sessions()).map((s) => s.loaded),
    [true, false, true],
  )
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_, options) => ({ response: options.cancelId })
  })
  assert.equal((await addon('remove')).name, 'Local fixture')
  assert.deepEqual(
    (await sessions()).map((s) => s.loaded),
    [true, false, true],
  )
  await app.evaluate(
    async ({ session }, ids) => {
      for (const id of ids) {
        const ses = session.fromPartition('persist:deck-' + id)
        await ses.cookies.set({
          url: 'https://example.invalid',
          name: 'fixture',
          value: id,
          expirationDate: Date.now() / 1000 + 3600,
        })
        await ses.cookies.flushStore()
      }
    },
    [a.id, b.id],
  )
  assert.ok(await change({ type: 'remove-profile', id: a.id }))
  await until(async () => !(await sessions())[0].cookie, 'Removed account retained its cookie')
  assert.deepEqual(
    (await sessions()).map((s) => s.loaded),
    [false, false, true],
  )
  assert.equal((await sessions())[1].cookie, b.id)
})

await run(async ({ app, page, change, addon, sessions }) => {
  const saved = await addon('list')
  assert.equal(saved.defaultOn, false)
  assert.deepEqual(saved.profiles, { [b.id]: false, [c.id]: true })
  assert.deepEqual(
    (await page.evaluate(async () => (await window.deck.boot()).state.profiles)).map((p) => p.id),
    [b.id, c.id],
  )
  assert.deepEqual(
    (await sessions()).map((s) => s.loaded),
    [false, false, true],
  )
  assert.deepEqual(
    (await sessions()).map((s) => s.cookie),
    [undefined, b.id, undefined],
  )

  await paintHiddenWindow(app, page)
  await app.evaluate(({ session }, id) => {
    const ses = session.fromPartition('persist:deck-' + id)
    ses.protocol.handle(
      'https',
      () =>
        new Response('<main><iframe srcdoc="<p>child</p>"></iframe></main>', {
          headers: { 'content-type': 'text/html' },
        }),
    )
  }, b.id)
  const column = makeColumn(b, 'home', { ...defaults, refreshSeconds: 0 })
  assert.ok(await change({ type: 'add-column', column }))
  await until(
    () =>
      app.evaluate(({ webContents }, url) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
        return wc && !wc.isLoading() && wc.mainFrame.frames.length === 1
      }, column.url),
    'Nested X page did not load',
  )
  const access = await app.evaluate(async ({ webContents }, url) => {
    const top = webContents.getAllWebContents().find((w) => w.getURL() === url).mainFrame
    return Promise.all(
      [top, top.frames[0]].map((frame) =>
        frame.executeJavaScript('[typeof window.deck, typeof require, typeof process]'),
      ),
    )
  }, column.url)
  const isolated = ['undefined', 'undefined', 'undefined']
  assert.deepEqual(access, [isolated, isolated])
})
console.log('Extension defaults, per-account overrides and isolated account removal survived restart')
