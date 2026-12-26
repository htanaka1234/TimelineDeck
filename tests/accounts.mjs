import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { buffer } from 'node:stream/consumers'
import { yazl } from 'playwright-core/lib/utilsBundle'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { getCurrentFuseWire } from '@electron/fuses'
import { fusesFor } from '../scripts/fuses.mjs'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { closePanel, paintHiddenWindow, panelWindow, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-accounts-'))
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
    args: [...(executablePath ? [] : ['.']), '--test-deck', '--first-login', '--user-data-dir=' + dir],
    env,
  })
  try {
    const page = await app.firstWindow()
    await page.waitForSelector('.app', { state: 'attached' })
    assert.equal(app.windows().length, 1, 'Existing accounts should open the deck without login')
    const change = (change) =>
      page.evaluate(([deck, edit]) => window.deck.change(deck, edit), [state.active, change])
    const addon = async (action, profile, value) => {
      const list = await page.evaluate((cmd) => window.deck.capabilities.extensions.extensions(cmd), {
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
if (executablePath) {
  const wire = await getCurrentFuseWire(executablePath)
  for (const [fuse, on] of Object.entries(fusesFor(process.platform)))
    assert.equal(String.fromCharCode(wire[fuse]), on ? '1' : '0', 'Fuse ' + fuse)
  if (process.platform !== 'darwin') {
    const partition = path.join(dir, 'Partitions', 'deck-' + b.id)
    const file = [path.join(partition, 'Network', 'Cookies'), path.join(partition, 'Cookies')].find((f) =>
      existsSync(f),
    )
    const database = await readFile(file)
    assert.ok(database.includes('example.invalid'), 'Cookie database does not contain the test cookie')
    assert.ok(!database.includes(b.id), 'Cookie value is stored as plain text')
  }
}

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

  const editCarol = async () => {
    await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 2 }))
    const accounts = await panelWindow(app, 'settings')
    await accounts.locator('.line').filter({ hasText: 'carol' }).getByRole('button', { name: '編集' }).click()
    return accounts
  }
  const current = () => page.evaluate(async () => (await window.deck.boot()).state)
  const before = await current()
  await app.evaluate(({ session }, id) => {
    session.fromPartition('persist:deck-' + id).protocol.handle('https', () => new Response('fixture'))
  }, c.id)
  await page.evaluate((profile) => window.deck.panel({ mode: 'add', profile }), b.id)
  await panelWindow(app, 'add')
  const editor = await editCarol()
  await editor.getByLabel('表示名', { exact: true }).fill('Carol')
  await closePanel(app, 'タイルを追加', 'settings')
  await closePanel(app, 'ホーム', 'add')
  const withTile = await current()
  assert.equal(withTile.profiles.find((p) => p.id === c.id).name, 'Carol')
  assert.equal(withTile.decks.find((d) => d.id === before.active).columns.at(-1).profile, c.id)

  const accounts = await editCarol()
  await accounts.getByRole('button', { name: 'デッキを作成', exact: true }).click()
  await accounts.getByPlaceholder('デッキ名').fill('Carol')
  await closePanel(app, '作成', 'settings')
  const after = await current()
  assert.equal(after.decks.at(-1).primary, c.id)
  assert.equal(after.primary, before.primary)
  assert.deepEqual(
    after.profiles.map((p) => p.id),
    [b.id, c.id],
  )
})
const settings = path.join(dir, 'extensions', 'settings.json')
const config = JSON.parse(await readFile(settings, 'utf8'))
Object.assign(config.fixture, {
  repo: 'example/fixture',
  tag: 'v1',
  asset: 'chrome-1.0.zip',
  nextCheck: Date.now() + 3600000,
})
await writeFile(settings, JSON.stringify(config))
await run(async ({ app, page, addon, sessions }) => {
  const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'))
  async function release(version, permissions, broken = false) {
    const zip = new yazl.ZipFile()
    zip.addBuffer(Buffer.from(JSON.stringify({ ...manifest, version, permissions })), 'manifest.json')
    if (!broken) zip.addBuffer(Buffer.from(''), 'fixture.js')
    zip.end()
    const bytes = (await buffer(zip.outputStream)).toString('base64')
    await app.evaluate(
      ({ dialog }, { version, bytes }) => {
        globalThis.prompts = []
        dialog.showMessageBox = async (_, opts) => {
          globalThis.prompts.push(opts.detail)
          return { response: 0 }
        }
        const url = 'https://github.com/example/fixture/releases/download/v' + version + '/'
        globalThis.fetch = async (target) => {
          if (target === 'https://api.github.com/repos/example/fixture/releases/latest')
            return Response.json({
              tag_name: 'v' + version,
              assets: ['firefox', 'chrome'].map((browser) => {
                const name = browser + '-' + version + '.zip'
                return { name, browser_download_url: url + name }
              }),
            })
          if (target === url + 'chrome-' + version + '.zip') return new Response(Buffer.from(bytes, 'base64'))
          throw Error('Unexpected request ' + target)
        }
      },
      { version, bytes },
    )
  }
  assert.equal((await addon('list')).autoUpdate, false)
  await release('2.0', [])
  await addon('autoUpdate', undefined, true)
  await until(
    async () => (await addon('list')).version === '2.0' && (await sessions())[2].loaded,
    'Silent update did not run',
  )
  assert.deepEqual(await app.evaluate(() => globalThis.prompts), [])
  assert.deepEqual(
    (await sessions()).map((s) => s.loaded),
    [false, false, true],
  )
  await addon('autoUpdate', undefined, false)
  await release('2.1', [], true)
  await addon('autoUpdate', undefined, true)
  await until(
    () =>
      page.evaluate(async () =>
        (await window.deck.capabilities.extensions.extensions({ action: 'list' }))[0].error?.includes('自動更新'),
      ),
    'Broken update did not report failure',
  )
  assert.equal((await sessions())[2].loaded, true)
  assert.equal((await addon('autoUpdate', undefined, false)).version, '2.0')
  await release('3.0', ['storage'])
  await addon('autoUpdate', undefined, true)
  await until(async () => await app.evaluate(() => globalThis.prompts.length === 1), 'Missing permission prompt')
  assert.match(await app.evaluate(() => globalThis.prompts[0]), /storage/)
  assert.equal((await addon('list')).version, '2.0')
  assert.equal((await addon('list')).available, 'v3.0')
})
await run(async ({ addon }) => {
  const saved = await addon('list')
  assert.equal(saved.autoUpdate, true)
  assert.equal(saved.available, 'v3.0')
  assert.equal(saved.version, '2.0')
  await addon('autoUpdate', undefined, false)
})
await run(async ({ app, page, addon }) => {
  assert.equal((await addon('list')).autoUpdate, false)
  const zip = new yazl.ZipFile()
  zip.addBuffer(
    Buffer.from(JSON.stringify({ manifest_version: 3, name: 'New from GitHub', version: '1.0' })),
    'manifest.json',
  )
  zip.end()
  const bytes = (await buffer(zip.outputStream)).toString('base64')
  await app.evaluate(({ dialog }, bytes) => {
    dialog.showMessageBox = async () => ({ response: 1 })
    const url = 'https://github.com/example/new/releases/download/v1/new.zip'
    globalThis.fetch = async (target) =>
      target === url
        ? new Response(Buffer.from(bytes, 'base64'))
        : Response.json({ tag_name: 'v1', assets: [{ name: 'new.zip', browser_download_url: url }] })
  }, bytes)
  const list = await page.evaluate(() =>
    window.deck.capabilities.extensions.extensions({ action: 'install', key: 'https://github.com/example/new' }),
  )
  const added = list.find((item) => item.repo === 'example/new')
  assert.deepEqual([added.defaultOn, added.autoUpdate], [false, false])
  assert.ok(
    await app.evaluate(
      ({ session }, ids) =>
        ids.every((id) =>
          session
            .fromPartition('persist:deck-' + id)
            .extensions.getAllExtensions()
            .every((ext) => ext.name !== 'New from GitHub'),
        ),
      [b.id, c.id],
    ),
    'A new GitHub extension must stay off until it is enabled',
  )
})
console.log('Extension defaults, account isolation, automatic updates and permission prompts passed')
