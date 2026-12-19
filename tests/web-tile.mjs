import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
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
      permissions: ['activeTab'],
      action: { default_popup: 'popup.html', default_icon: 'icon.png' },
      background: { service_worker: 'worker.js', type: 'module' },
      options_page: 'options.html',
    }),
  )
  await writeFile(
    path.join(extension, 'icon.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  )
  await writeFile(path.join(extension, 'popup.html'), '<output></output><script src="popup.js"></script>')
  await writeFile(
    path.join(extension, 'popup.js'),
    `chrome.tabs.query({active:true,currentWindow:true}, tabs => {
       const tabId = tabs[0].id
       chrome.action.setBadgeText({tabId, text:'42'})
       chrome.action.setBadgeBackgroundColor({tabId, color:[12,34,56,255]})
       const imageData = new ImageData(16,16)
       imageData.data.fill(255)
       chrome.action.setIcon({tabId, imageData})
       document.querySelector('output').textContent = tabs[0]?.url || 'No active tab'
     })`,
  )
  await writeFile(
    path.join(extension, 'worker.js'),
    `const api = self.browser || self.chrome
     api.commands.onCommand.addListener(() => {})
     api.action.setBadgeText({text:'OK'})
     api.runtime.onMessage.addListener((message, sender, reply) => reply('Web test options'))`,
  )
  await writeFile(path.join(extension, 'options.html'), '<h1></h1><script src="options.js"></script>')
  await writeFile(
    path.join(extension, 'options.js'),
    "chrome.runtime.sendMessage('load').then(title => document.querySelector('h1').textContent = title)",
  )
  let secondPageLoads = 0
  const server = createServer((req, res) => {
    if (req.url === '/second') secondPageLoads++
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'text/html')
    if (req.url === '/frame') return res.end('<meta http-equiv="refresh" content="1">')
    res.end(
      (req.url === '/second' ? '<iframe src="/frame"></iframe>' : '') +
        '<a href="/second">Second page</a><a target="_blank" href="/popup" style="position:fixed;inset:0">New window</a>',
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const base = 'http://127.0.0.1:' + server.address().port
    const state = initialState()
    state.decks[0].columns = []
    state.prefs = { ...state.prefs, preferredBrowser: 'web', idleMinutes: 0 }
    assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
    await page.reload()
    await page.locator('.app').waitFor()
    const open = () => page.evaluate((url) => window.deck.link(url), base + '/first')
    await open()
    const tile = page.locator('.web-column')
    const icons = tile.getByRole('button', { name: 'Web test', exact: true })
    assert.equal(await icons.count(), 0)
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
    const openTileSettings = async () => {
      await tile.locator('.col-head').hover()
      await tile.getByRole('button', { name: 'タイル設定' }).click()
      return panelWindow(app, 'edit')
    }
    const refreshInterval = (panel) => panel.getByRole('spinbutton', { name: /自動更新間隔/ })
    const refresh = refreshInterval(await openTileSettings())
    assert.equal(await refresh.inputValue(), '0')
    const beforeReload = secondPageLoads
    await refresh.fill('5')
    await closePanel(app, '適用', 'edit')
    await until(() => secondPageLoads > beforeReload, 'Auto refresh did not reload the current page')
    await at(base + '/second')
    const refreshAgain = refreshInterval(await openTileSettings())
    assert.equal(await refreshAgain.inputValue(), '5')
    await refreshAgain.fill('0')
    await closePanel(app, '適用', 'edit')
    const beforeDisabled = secondPageLoads
    await wait(7000)
    assert.equal(secondPageLoads, beforeDisabled, 'Auto refresh reloaded after it was disabled')
    await open()
    await at(base + '/first')
    assert.equal(await tile.count(), 1)
    const panel = await openTileSettings()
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
          ({ webContents }, url) =>
            webContents.getAllWebContents().some((w) => w.getURL() === url && !w.isLoading()),
          base + '/manual',
        ),
      'Manual address did not load in a new Web tile',
    )
    await app.evaluate(({ shell }) => {
      shell.openExternal = async (url) => {
        globalThis.opened = url
      }
    })
    const popup = (shift) =>
      app.evaluate(
        ({ webContents }, { url, shift }) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          wc.focus()
          for (const type of ['mouseDown', 'mouseUp']) {
            wc.sendInputEvent({
              type,
              button: 'left',
              x: 40,
              y: 40,
              clickCount: 1,
              modifiers: shift ? ['shift'] : [],
            })
          }
        },
        { url: base + '/manual', shift },
      )
    const prefer = (preferredBrowser) =>
      page.evaluate(
        ([deck, preferredBrowser]) =>
          window.deck.change(deck, { type: 'preferences', patch: { preferredBrowser } }),
        [state.active, preferredBrowser],
      )
    async function checkNewTile(path) {
      await until(
        async () =>
          (await tile.count()) === 3 && (await tile.nth(2).getByLabel('アドレス').inputValue()) === base + path,
        'Expected a new tile on the right',
      )
      assert.equal(await next.inputValue(), base + '/manual')
      assert.equal(await app.evaluate(() => globalThis.opened), undefined)
      await tile.nth(2).getByRole('button', { name: 'タイルを閉じる', exact: true }).click()
      await until(async () => (await tile.count()) === 2, 'Extra tile not removed')
    }
    await popup(true)
    await checkNewTile('/popup')
    await next.fill(base + '/shift-enter')
    await next.press('Shift+Enter')
    await checkNewTile('/shift-enter')
    const linkMenu = (path, destination) =>
      app.evaluate(
        ({ Menu, webContents }, [source, linkURL, destination]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === source)
          const original = Menu.prototype.popup
          let labels
          try {
            Menu.prototype.popup = function () {
              labels = this.items.map((i) =>
                i.submenu ? [i.label, ...i.submenu.items.map((j) => j.label)] : i.label,
              )
              this.items
                .find((i) => i.label === 'リンクを開く')
                .submenu.items.find((i) => i.label === destination)
                .click()
              this.emit('menu-will-close')
            }
            wc.emit('context-menu', {}, { linkURL })
          } finally {
            Menu.prototype.popup = original
          }
          return labels
        },
        [base + '/manual', base + path, destination],
      )
    const linkItems = [['リンクを開く', '外部ブラウザ', 'ブラウザタイル（既定）', '新しいタイル']]
    assert.deepEqual(await linkMenu('/from-menu', 'ブラウザタイル（既定）'), linkItems)
    await until(
      async () => (await tile.first().getByLabel('アドレス').inputValue()) === base + '/from-menu',
      'Browser tile menu did not reuse the first tile',
    )
    assert.equal(await next.inputValue(), base + '/manual')
    assert.equal(await app.evaluate(() => globalThis.opened), undefined)
    assert.deepEqual(await linkMenu('/new-from-menu', '新しいタイル'), linkItems)
    await checkNewTile('/new-from-menu')
    await tile.nth(1).getByRole('button', { name: '外部ブラウザーで開く' }).click()
    await until(
      () => app.evaluate((_, url) => globalThis.opened === url, base + '/manual'),
      'Toolbar external button did not use the external browser',
    )
    await prefer('default')
    await popup(true)
    await until(
      () => app.evaluate((_, url) => globalThis.opened === url, base + '/popup'),
      'Shift did not open externally',
    )
    assert.equal(await next.inputValue(), base + '/manual')
    // The default browser keeps links even though the first tile is this deck's link tile.
    await page.evaluate((url) => window.deck.link(url), base + '/default-link')
    await until(
      () => app.evaluate((_, url) => globalThis.opened === url, base + '/default-link'),
      'The default browser did not keep an unchosen link',
    )
    assert.equal(await tile.first().getByLabel('アドレス').inputValue(), base + '/from-menu')
    await prefer('web')
    await popup(false)
    await until(
      async () => (await next.inputValue()) === base + '/popup',
      'New window did not stay in its source tile',
    )
    assert.equal(await tile.first().getByLabel('アドレス').inputValue(), base + '/from-menu')
    // The first tile became this deck's link tile when it was opened for a link.
    const level = (i) => tile.nth(i).locator('.link-priority').getAttribute('data-level')
    const levels = async (expected, message) =>
      until(async () => (await level(0)) + ',' + (await level(1)) === expected, message)
    await levels('deck,normal', 'The tile opened for a link is not the deck link tile')
    await tile.nth(1).locator('.link-priority').click()
    await levels('normal,deck', 'Switching another tile did not move the deck link tile')
    await page.evaluate((url) => window.deck.link(url), base + '/to-second')
    await until(
      async () => (await next.inputValue()) === base + '/to-second',
      'Link did not open in the link tile',
    )
    assert.equal(await tile.first().getByLabel('アドレス').inputValue(), base + '/from-menu')
    await tile.first().locator('.link-priority').click()
    await levels('deck,normal', 'The last switched tile did not keep the deck level')
    await tile.first().locator('.link-priority').click()
    await levels('all,normal', 'The tile did not take links from every deck')
    await tile.first().locator('.link-priority').click()
    await levels('normal,normal', 'The switch did not return to normal')
    await tile.first().locator('.link-priority').click()
    await levels('deck,normal', 'The switch did not cycle back to the deck level')
    await next.fill(base + '/popup')
    await next.press('Enter')
    await until(
      () =>
        app.evaluate(
          ({ webContents }, url) =>
            webContents.getAllWebContents().some((w) => w.getURL() === url && !w.isLoading()),
          base + '/popup',
        ),
      'Address did not return to the popup page',
    )
    await tile.last().locator('.col-head').hover()
    await tile.last().getByRole('button', { name: 'タイル設定' }).click()
    const edit = await panelWindow(app, 'edit')
    const blocking = edit.getByRole('switch', { name: '新規ウィンドウをブロック' })
    assert.ok(await blocking.isChecked())
    await blocking.uncheck()
    await closePanel(app, '適用', 'edit')
    await app.evaluate(
      ({ webContents }, base) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === base + '/popup')
          .executeJavaScript("window.open('/preferred'); void 0", true),
      base,
    )
    await until(
      async () => (await tile.first().getByLabel('アドレス').inputValue()) === base + '/preferred',
      'Disabled blocking did not use preferred browser',
    )
    assert.equal(await icons.count(), 2)
    assert.ok(
      await icons
        .last()
        .locator('img')
        .evaluate((img) => img.naturalWidth > 0),
    )
    const originalIcon = await icons.first().locator('img').getAttribute('src')
    await until(async () => (await icons.allTextContents()).join() === 'OK,OK', 'Worker badge missing')
    for (const [index, path] of [
      [0, '/preferred'],
      [1, '/popup'],
    ]) {
      await icons.nth(index).click()
      const popupWindow = () => app.windows().find((w) => w.url().endsWith('/popup.html'))
      await until(() => !!popupWindow(), 'Extension popup did not open')
      const popup = popupWindow()
      await popup.locator('output:not(:empty)').waitFor()
      assert.equal(await popup.locator('output').innerText(), base + path)
      const button = icons.nth(index)
      await until(async () => (await button.textContent()) === '42', 'Popup badge missing')
      assert.equal(
        await button.locator('.web-badge').evaluate((b) => getComputedStyle(b).backgroundColor),
        'rgb(12, 34, 56)',
      )
      await until(
        async () => (await button.locator('img').getAttribute('src')) !== originalIcon,
        'Icon did not change',
      )
      assert.equal(await icons.nth(1 - index).textContent(), 'OK')
      await popup.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
        await chrome.action.setBadgeText({ tabId: tab.id, text: null })
      })
      await until(async () => (await button.textContent()) === 'OK', 'Badge did not revert')
      await app.evaluate(({ webContents }) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().endsWith('/popup.html'))
          .sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }),
      )
      await until(() => popup.isClosed(), 'Escape did not dismiss the popup')
    }
    await page.evaluate(() =>
      window.deck.extensions({ action: 'toggle', key: 'web-test', profile: 'web', value: false }),
    )
    await icons.first().waitFor({ state: 'detached' })
    const blockers = ['alpha', 'beta']
    for (const key of blockers) {
      const folder = path.join(dir, 'extensions', key)
      await mkdir(folder)
      await writeFile(
        path.join(folder, 'manifest.json'),
        JSON.stringify({
          manifest_version: 3,
          name: key,
          version: '1',
          action: {},
          background: { service_worker: 'worker.js' },
          permissions: ['declarativeNetRequest', 'declarativeNetRequestFeedback'],
        }),
      )
      await writeFile(
        path.join(folder, 'worker.js'),
        `
        const dnr = chrome.declarativeNetRequest
        dnr.setExtensionActionOptions({displayActionCountAsBadgeText:true})
        dnr.updateSessionRules({addRules:['${key}', 'both', 'pass'].map((name,i)=>({
          id:i+1, action:{type:name==='pass'?'allow':'block'},condition:{urlFilter:'/test-'+name}
        }))}).then(()=>chrome.action.setBadgeText({text:'0'}))`,
      )
      await page.evaluate(
        (key) => window.deck.extensions({ action: 'toggle', key, profile: 'web', value: true }),
        key,
      )
    }
    const badges = (i) => tile.nth(i).locator('.web-actions button').allTextContents()
    await until(async () => (await badges(0)).join() === '0,0', 'Blockers did not initialize')
    const request = (name) =>
      app.evaluate(
        ({ webContents }, [url, name]) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL() === url)
            .executeJavaScript("fetch('/test-" + name + "').then(r=>r.status,()=>0)"),
        [base + '/preferred', name],
      )
    assert.equal(await request('pass'), 200)
    for (const name of ['alpha', 'beta', 'beta']) assert.equal(await request(name), 0)
    await until(async () => (await badges(0)).join() === '1,2', 'Wrong counts for distinct rules')
    assert.equal(await request('both'), 0)
    await until(
      async () => ['2,2', '1,3'].includes((await badges(0)).join()),
      'Shared request was not counted once',
    )
    assert.deepEqual(await badges(1), ['0', '0'])
    for (const key of blockers)
      await page.evaluate(
        (key) => window.deck.extensions({ action: 'toggle', key, profile: 'web', value: false }),
        key,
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
    await prefer('default')
    await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 4 }))
    const settings = await panelWindow(app, 'settings')
    await settings.getByRole('button', { name: 'Chromeウェブストアを開く' }).click()
    await until(
      async () =>
        (await tile.first().getByLabel('アドレス').inputValue()) ===
        'https://chromewebstore.google.com/category/extensions',
      'Store did not open in the first tile',
    )
    assert.equal(await tile.count(), 2)
    await prefer('web')
    await page.evaluate((url) => window.deck.link(url), store)
    const install = page.getByRole('button', { name: 'TimelineDeck に追加' })
    await install.click()
    await page.locator('.store-install [role=alert]').waitFor()
    assert.deepEqual(
      await page.evaluate(async () => (await window.deck.extensions({ action: 'list' })).map((i) => i.key)),
      [...blockers, 'web-test'],
    )
    await page.evaluate((url) => window.deck.link(url), base + '/ordinary')
    await install.waitFor({ state: 'detached' })
    console.log(
      'Web tile history, auto refresh, popup routing, Shift-click, isolation, extension options and store controls passed',
    )
  } finally {
    server.close()
  }
} finally {
  await app.close()
}
