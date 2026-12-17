import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { initialState } from '@timelinedeck/core/model'
import { _electron } from 'playwright-core'
import { executablePath } from './executable.mjs'
import { closePanel, paintHiddenWindow, panelWindow, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-web-tile-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  env,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir, '--test-deck'],
})
try {
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  const extension = path.join(dir, 'extensions', 'web-test')
  await mkdir(extension, { recursive: true })
  await writeFile(
    path.join(extension, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Web test',
      short_name: 'uBO Lite',
      author: 'Raymond Hill',
      version: '1',
      background: { service_worker: 'worker.js', type: 'module' },
      options_page: 'options.html',
    }),
  )
  await writeFile(
    path.join(extension, 'worker.js'),
    `const api = self.browser || self.chrome
     api.commands.onCommand.addListener(() => {})
     api.runtime.onMessage.addListener((message, sender, reply) => reply('Web test options'))`,
  )
  await writeFile(path.join(extension, 'options.html'), '<h1></h1><script src="options.js"></script>')
  await writeFile(
    path.join(extension, 'options.js'),
    "chrome.runtime.sendMessage('load').then(title => document.querySelector('h1').textContent = title)",
  )
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<a href="/second">Second page</a>')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const base = 'http://127.0.0.1:' + server.address().port
    const state = initialState()
    state.decks[0].columns = []
    state.prefs = { ...state.prefs, preferredBrowser: 'web' }
    assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
    await page.reload()
    await page.locator('.app').waitFor()
    const open = () => page.evaluate((url) => window.deck.link(url), base + '/first')
    await open()
    const tile = page.locator('.web-column')
    const address = tile.getByLabel('アドレス')
    const at = (url) => until(async () => (await address.inputValue()) === url, 'Expected address ' + url)
    await at(base + '/first')
    await until(
      () =>
        app.evaluate(
          ({ webContents }, url) =>
            webContents.getAllWebContents().some((w) => w.getURL() === url && !w.isLoading()),
          base + '/first',
        ),
      'Web tile did not load',
    )
    await app.evaluate(async ({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      if (await wc.executeJavaScript('!!window.deck || !!window.require')) throw Error('Exposed app API')
      await wc.executeJavaScript('document.querySelector("a").click()', true)
    }, base + '/first')
    await at(base + '/second')
    await address.fill('unfinished')
    await tile.getByRole('button', { name: '戻る', exact: true }).click()
    await at(base + '/first')
    await tile.getByRole('button', { name: '進む', exact: true }).click()
    await at(base + '/second')
    await open()
    await at(base + '/first')
    assert.equal(await tile.count(), 1)
    await tile.locator('.col-head').hover()
    await tile.getByRole('button', { name: 'タイル設定' }).click()
    const panel = await panelWindow(app, 'edit')
    const toggle = panel.getByRole('switch', { name: 'Web test' })
    assert.equal(await toggle.isChecked(), false)
    await toggle.click()
    await panel.getByRole('button', { name: 'Web test の設定' }).click()
    await until(
      async () => app.windows().some((p) => p.url().startsWith('chrome-extension://')),
      'Extension options did not open',
    )
    const options = app.windows().find((p) => p.url().startsWith('chrome-extension://'))
    await options.getByRole('heading', { name: 'Web test options' }).waitFor({ timeout: 5000 })
    await options.close()
    await panel.getByLabel('URL', { exact: true }).fill('')
    await closePanel(app, '適用', 'edit')
    await at('')
    assert.ok(await tile.getByRole('button', { name: '戻る', exact: true }).isDisabled())
    await page.locator('.drawer-edge').hover()
    await page.locator('.add-button').click()
    const add = page.getByRole('navigation', { name: 'タイルを追加' })
    await add.getByRole('button', { name: 'Webブラウジング', exact: true }).click()
    const next = tile.nth(1).getByLabel('アドレス')
    await next.fill(base + '/manual')
    await next.press('Enter')
    await until(
      () =>
        app.evaluate(
          ({ webContents }, url) => webContents.getAllWebContents().some((w) => w.getURL() === url),
          base + '/manual',
        ),
      'Manual address did not load in a new Web tile',
    )
    const store = 'https://chromewebstore.google.com/detail/example/' + 'a'.repeat(32)
    await app.evaluate(({ session }) => {
      const web = session.fromPartition('persist:web-tiles')
      web.protocol.handle(
        'https',
        () => new Response('<h1>Store</h1>', { headers: { 'Content-Type': 'text/html' } }),
      )
      globalThis.fetch = async () => new Response('unsigned')
    })
    await page.evaluate((url) => window.deck.link(url), store)
    const install = page.getByRole('button', { name: 'TimelineDeck に追加' })
    await install.click()
    await page.locator('.store-install [role=alert]').waitFor()
    assert.deepEqual(
      await page.evaluate(async () => (await window.deck.extensions({ action: 'list' })).map((i) => i.key)),
      ['web-test'],
    )
    await page.evaluate((url) => window.deck.link(url), base + '/ordinary')
    await install.waitFor({ state: 'detached' })
    console.log(
      'Web tile history, preferred links, isolation, extension options and unsigned store rejection passed',
    )
  } finally {
    server.close()
  }
} finally {
  await app.close()
}
