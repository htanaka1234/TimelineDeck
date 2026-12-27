import { changedHere, resetSection, setNumber } from './windows.mjs'
import { executablePath } from './executable.mjs'
import { _electron } from 'playwright-core'
import { mkdtemp } from 'node:fs/promises'
import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { columnDisplay, id, initialState, register, makeColumn, defaults } from '@timelinedeck/core/model'
import { paintHiddenWindow, panelWindow, closePanel, setIdleSeconds, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-filter-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  env,
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
})
try {
  const page = await app.firstWindow()
  await setIdleSeconds(app, 0)
  await paintHiddenWindow(app, page)
  const account = { id: id(), name: 'Sample', handle: 'fixture', badge: 'F', color: '#0055ff' }
  const other = { ...account, id: id(), handle: 'other', name: 'Other' }
  const state = register(register(initialState(), account), other)
  state.prefs = { ...state.prefs, pinToolbar: true }
  const [deck] = state.decks
  deck.pinSidebar = true
  const col = (kind) => makeColumn(account, kind, { ...defaults, refreshSeconds: 0 })
  deck.columns = [col('home'), col('bookmarks')]
  state.decks.push({ ...deck, id: id(), columns: [col('likes'), makeColumn(other, 'home', defaults)] })
  const remoteFilter = { regions: ['JP'], languages: ['ja'], showRegion: true }
  const hidden = col('mentions')
  hidden.overrides.active.filter = remoteFilter
  state.decks[1].columns.push(hidden)
  const searches = ['https://x.com/search?q=first', 'https://x.com/search?q=second&src=typed_query&f=live']
  state.profiles[0].searches = searches
  await app.evaluate(({ session }, profile) => {
    globalThis.testDeck.setContentSize(1100, 700)
    globalThis.about = []
    const html = (body) =>
      new Response('<!doctype html><html lang="ja"><meta charset="utf-8"><main>' + body + '</main></html>', {
        headers: { 'content-type': 'text/html' },
      })
    session.fromPartition('persist:deck-' + profile).protocol.handle('https', async (req) => {
      const url = new URL(req.url)
      if (url.origin !== 'https://x.com') return new Response('', { status: 403 })
      if (url.pathname.endsWith('/about')) {
        globalThis.about.push(url.pathname)
        if (globalThis.hold) {
          await new Promise((resolve) => {
            globalThis.hold[url.pathname.split('/')[1]] = resolve
          })
          if (url.pathname !== '/skip/about') return html('<div>Account based in</div><div>Japan</div>')
        }
        return html(
          url.pathname === '/fuji/about'
            ? '<h2>このアカウントについて</h2><div>アカウントの所在地</div><div>Japan</div><div>接続元</div><div>United States</div>'
            : '<div role="dialog"><div>Account based in</div><div>United States</div></div>',
        )
      }
      const post = (handle, lang, n) =>
        '<div data-testid="cellInnerDiv"><article data-testid="tweet" id="p' +
        n +
        '">' +
        '<a href="/' +
        handle +
        '/status/' +
        n +
        '"><time>4m</time></a><div data-testid="tweetText" lang="' +
        lang +
        '">Post ' +
        n +
        '</div></article></div>'
      if (globalThis.waitForHome) {
        if (url.pathname === '/home') return html('<div role="progressbar">Loading</div>')
        return html(post('slow', 'ja', 9))
      }
      if (globalThis.hold && url.pathname === '/home') {
        const first = globalThis.reload ? post('fresh', 'ja', 6) : post('skip', 'ja', 5)
        return html(
          '<style>body{margin:0;height:3000px;overflow-anchor:none} main{height:240px;overflow:auto} article{height:300px}</style>' +
            first +
            post('fuji', 'ja', 1) +
            post('below', 'ja', 7) +
            `<script>
          window.notice=()=>{
            const button=document.createElement('button')
            button.textContent='1 件のポストを表示'
            button.onclick=()=>{
              button.remove()
              document.querySelector('main').insertAdjacentHTML('afterbegin','${post('latest', 'ja', 8)}')
              document.querySelector('main').scrollTop=85
              scrollTo(0,312)
            }
            document.querySelector('main').prepend(button)
          }
          document.querySelector('main').scrollTop=115
          scrollTo(0,256)
          </script>`,
        )
      }
      return html(post('fuji', 'ja', 1) + post('city', 'ja', 2) + post('other', 'en', 3) + post('fuji', 'ja', 4))
    })
  }, account.id)
  // An older install can have a per-host zoom stored in this X session.
  const originalZoom = await app.evaluate(async ({ session, WebContentsView }, id) => {
    const probe = new WebContentsView({ webPreferences: { session: session.fromPartition('persist:deck-' + id) } })
    globalThis.zoomProbe = probe
    await probe.webContents.loadURL('https://x.com/zoom-test')
    probe.webContents.setZoomFactor(2.35)
    return probe.webContents.getZoomFactor()
  }, account.id)
  assert.ok(Math.abs(originalZoom - 2.35) < 0.001)
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()
  const posts = (column) =>
    app.evaluate(({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      if (!wc || wc.isLoading()) return ''
      return wc.executeJavaScript(
        `[...document.querySelectorAll('article')].filter(el=>el.checkVisibility()).map(el=>el.id+':'+(el.querySelector('time').dataset.deckRegion||'')).join(',')`,
      )
    }, column.url)
  const [left, right] = deck.columns
  const all = 'p1:,p2:,p3:,p4:'
  const expectPosts = (col, expected) =>
    until(async () => (await posts(col)) === expected, 'Missing posts ' + expected, 20000)
  const visits = () => app.evaluate(() => globalThis.about)
  const saved = () => page.evaluate(async () => (await window.deck.boot()).state)
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const choices = async (p, index) => {
    const section = p.locator('.filter-choices').nth(index)
    await section.locator('summary').click()
    await section.locator('input[type=search]').waitFor()
    return section
  }
  const check = (section, name) => section.getByRole('checkbox', { name, exact: true }).check()
  await expectPosts(left, all)
  await expectPosts(right, all)
  const zooms = () =>
    app.evaluate(() =>
      globalThis.testDeck.contentView.children
        .filter((host) => host.getVisible() && host.children[0]?.webContents)
        .map((host) => Math.round(host.children[0].webContents.getZoomFactor() * 100)),
    )
  assert.deepEqual(await zooms(), [100, 100])
  await button(page, '設定').click()
  const settings = await panelWindow(app, 'settings')
  await button(settings, '表示').click()
  await settings.locator('#page-zoom').fill('85')
  await until(
    async () => (await saved()).prefs.pageZoom === 85 && (await zooms()).join() === '85,85',
    'Page zoom not applied',
  )
  await settings.locator('#page-zoom ~ button').click()
  await until(async () => (await zooms()).join() === '100,100', 'Could not reset page zoom')
  assert.equal(
    await app.evaluate(() => {
      const wc = globalThis.zoomProbe.webContents
      const zoom = wc.getZoomFactor()
      wc.close()
      return zoom
    }),
    originalZoom,
  )
  console.log('Isolated 235% host zoom, live column zoom and reset passed')
  await button(settings, 'タイルの標準設定').click()
  const langs = await choices(settings, 1)
  await check(langs, '日本語')
  await until(
    async () => (await saved()).prefs.defaults.filter?.languages.includes('ja'),
    'Language default not saved',
  )
  // Columns without their own selection follow the default immediately.
  await expectPosts(left, 'p1:,p2:,p4:')
  await expectPosts(right, 'p1:,p2:,p4:')
  assert.deepEqual(await visits(), [])
  const row = page.locator('.rail-column').first()
  await row.hover()
  await button(row, 'タイル設定').click()
  const editor = await panelWindow(app, 'edit')
  await editor.getByRole('textbox', { name: 'タイル名', exact: true }).fill('テスト')
  const areas = await choices(settings, 0)
  await check(areas, '日本')
  await settings.getByRole('switch', { name: '投稿者の国・地域を表示' }).check()
  await expectPosts(left, 'p1:日本,p4:日本')
  await expectPosts(right, 'p1:日本,p4:日本')
  const defaultsAfter = (await saved()).prefs.defaults.filter
  assert.deepEqual(defaultsAfter, { regions: ['JP'], languages: ['ja'], showRegion: true })
  assert.equal((await saved()).decks[1].columns[0].filter, undefined)
  assert.deepEqual(columnDisplay(await saved(), (await saved()).decks[1].columns[0]).filter, defaultsAfter)
  assert.equal(await editor.getByRole('textbox', { name: 'タイル名', exact: true }).inputValue(), 'テスト')
  const local = await choices(editor, 0)
  assert.equal(await changedHere(editor, 'filter'), false)
  await local.getByRole('checkbox', { name: '日本', exact: true }).uncheck()
  assert.equal(await changedHere(editor, 'filter'), true)
  await check(local, 'アメリカ合衆国')
  await closePanel(app, '適用', 'edit')
  await expectPosts(left, 'p2:アメリカ合衆国')
  assert.deepEqual((await visits()).sort(), ['/city/about', '/fuji/about'])
  assert.equal(await posts(right), 'p1:日本,p4:日本')
  assert.equal((await saved()).decks[0].columns[0].title, 'テスト')
  await button(areas, '指定を解除').click()
  await button(langs, '指定を解除').click()
  await settings.getByRole('switch', { name: '投稿者の国・地域を表示' }).uncheck()
  await expectPosts(right, all)
  assert.equal(await posts(left), 'p2:アメリカ合衆国')

  const width = settings.getByPlaceholder('300–1600')
  const interval = settings.locator('#refresh-seconds')
  await setNumber(width, 401)
  await setNumber(interval, 90)
  const tiles = async () => (await saved()).decks.flatMap((d) => d.columns)
  await until(
    async () => (await tiles()).every((c) => c.width === 401 && c.refreshSeconds === 90),
    'Global defaults did not propagate',
  )
  await row.hover()
  await button(row, 'タイル設定').click()
  const edited = await panelWindow(app, 'edit')
  assert.equal(await changedHere(edited, 'filter'), true)
  await resetSection(edited, 'filter')
  assert.equal(await changedHere(edited, 'filter'), false)
  // A reset can be taken back until the panel closes.
  await button(edited, '国・地域と言語を元に戻す').click()
  assert.equal(await changedHere(edited, 'filter'), true)
  await resetSection(edited, 'filter')
  const tileWidth = edited.getByPlaceholder('300–1600')
  await setNumber(tileWidth, 406)
  assert.equal(await changedHere(edited, 'display'), true)
  await closePanel(app, '適用', 'edit')
  await expectPosts(left, all)
  await row.hover()
  await button(row, 'タイル設定').click()
  const reopened = await panelWindow(app, 'edit')
  const savedWidth = reopened.getByPlaceholder('300–1600')
  assert.equal(await savedWidth.inputValue(), '406')
  assert.equal(await changedHere(reopened, 'filter'), false)
  await resetSection(reopened, 'display')
  assert.equal(await changedHere(reopened, 'display'), false)
  await closePanel(app, '適用', 'edit')
  await button(settings, 'アカウント').click()
  await button(settings, '編集').first().click()
  const tileTab = settings.getByRole('tab', { name: 'タイルの標準設定' })
  await tileTab.click()
  assert.equal(await settings.locator('.override-state').count(), 5)
  await setNumber(width, 416)
  assert.equal(await changedHere(settings, 'display'), true)
  assert.equal(await changedHere(settings, 'refreshSeconds'), false)
  await setNumber(interval, 95)
  assert.equal(await changedHere(settings, 'refreshSeconds'), true)
  await until(
    async () =>
      (await tiles()).every((c) =>
        c.profile === account.id
          ? c.width === 416 && c.refreshSeconds === 95
          : c.width === 401 && c.refreshSeconds === 90,
      ),
    'Account defaults did not propagate',
  )
  await settings.getByRole('switch', { name: '画像をぼかす' }).check()
  await until(() => changedHere(settings, 'images'), 'Image setting was not saved for the account')
  for (const key of ['refreshSeconds', 'display', 'images']) {
    await resetSection(settings, key)
    await until(async () => !(await changedHere(settings, key)), key + ' did not return to the default')
  }
  assert.equal(await width.inputValue(), '401')
  assert.equal(await interval.inputValue(), '90')
  assert.equal(await settings.getByRole('switch', { name: '画像をぼかす' }).isChecked(), false)
  await button(settings, 'タイルの標準設定').click()
  await settings.getByRole('switch', { name: '自動更新する' }).uncheck()
  await until(
    async () => (await tiles()).every((c) => c.width === 401 && c.refreshSeconds === 0),
    'Resetting a section did not restore inheritance',
  )
  console.log('Changed sections stay local, and resetting them follows the global and account settings')
  await page.evaluate(
    ([deck, id]) =>
      window.deck.change(deck, {
        type: 'edit-column',
        id,
        patch: { filter: { regions: ['US'], languages: ['ja'], showRegion: true } },
      }),
    [deck.id, left.id],
  )
  await expectPosts(left, 'p2:アメリカ合衆国')
  await button(settings, 'アカウント').click()
  await button(settings, '編集').first().click()
  await tileTab.click()
  const applyDefaults = button(settings, '個別設定のタイルの画像と絞り込みをこの設定に戻す')
  await applyDefaults.click({ timeout: 3000 })
  await expectPosts(left, all)
  const remote = async () =>
    (await saved()).decks[1].columns.find((c) => c.id === hidden.id).overrides.active.filter
  assert.equal(await remote(), undefined)
  await button(settings.locator('.toast'), '元に戻す').click()
  await expectPosts(left, 'p2:アメリカ合衆国')
  assert.deepEqual(await remote(), remoteFilter)
  await applyDefaults.click()
  await expectPosts(left, all)
  console.log('Applied and undid account defaults in the current deck and an unopened deck')
  await closePanel(app, '閉じる', 'settings')
  // The embedded post has the opposite country/language to the writer.
  const changePosts = (script) =>
    app.evaluate(
      ({ webContents }, [url, script]) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url)
          .executeJavaScript(script),
      [left.url, script],
    )
  await changePosts(`
    document.querySelector('#p1').insertAdjacentHTML('beforeend',
      '<div data-testid="quoteTweet"><a href="/city/status/9"><time></time></a><div data-testid="tweetText" lang="en">US</div></div>')
    document.querySelector('#p2').insertAdjacentHTML('beforeend',
      '<div role="link"><div data-testid="User-Name"><a href="/fuji">Fuji</a></div><div data-testid="tweetText" lang="ja">JP</div></div>')
    document.querySelector('#p3').insertAdjacentHTML('afterbegin','<span>返信先：<a href="/fuji">@fuji</a></span>')
    document.querySelector('#p4 [data-testid=tweetText]').innerHTML='<span>Replying to someone</span>'
    document.querySelector('#p4').insertAdjacentHTML('beforeend','<button data-testid="reply">Reply</button>')
  `)
  await row.hover()
  await button(row, 'タイル設定').click()
  const rules = await panelWindow(app, 'edit')
  const countries = await choices(rules, 0)
  assert.equal(await countries.locator('input:checked').count(), 0)
  await check(countries, 'アメリカ合衆国')
  await button(countries, '指定を解除').click()
  const languages = await choices(rules, 1)
  await check(countries, '日本')
  await check(countries, 'アメリカ合衆国')
  await button(rules, '引用').click()
  assert.equal(await countries.getByRole('checkbox').count(), 2)
  await check(countries, '日本')
  await rules.getByRole('switch', { name: '投稿者の国・地域を表示' }).check()
  await check(languages, '日本語')
  await button(rules, 'リプライ').click()
  await check(languages, '日本語')
  await button(rules, 'タイムライン全体').click()
  await button(countries, '指定を解除').click()
  await check(languages, '日本語')
  await button(rules, '引用').click()
  assert.equal(await languages.getByRole('checkbox').count(), 1)
  assert.ok((await countries.getByRole('checkbox').count()) > 2)
  await button(rules, 'タイムライン全体').click()
  await button(languages, '指定を解除').click()
  await closePanel(app, '適用', 'edit')
  await expectPosts(left, 'p1:日本,p4:')
  assert.equal(await posts(right), all)
  await changePosts(`
    document.querySelector('#p2 a').href='/usa/status/2'
    document.querySelector('#p3 span').remove()
  `)
  await expectPosts(left, 'p1:日本,p3:,p4:')
  await until(async () => (await visits()).includes('/usa/about'), 'Missing quote-only region lookup')
  await changePosts(`
    document.querySelector('#p3').insertAdjacentHTML('afterbegin','<div data-testid="replyingTo">@fuji</div>')
    document.querySelector('#p4 [data-testid=tweetText]').lang='en'
  `)
  await expectPosts(left, 'p1:日本,p4:')
  // A conversation can omit the reply label. Recommendations after its
  // heading and the selected post itself must keep their own settings.
  await changePosts(`
    history.pushState({}, '', '/fuji/status/1')
    document.querySelector('#p3 [data-testid=replyingTo]').remove()
    document.querySelector('#p4').parentElement.insertAdjacentHTML('beforebegin','<h2 role="heading">More</h2>')
    document.querySelector('main').insertAdjacentHTML('beforeend',
      '<article id="p5" data-testid="tweet"><a href="/city/status/5"><time>4m</time></a><div data-testid="tweetText" lang="en">More</div></article>')
  `)
  await expectPosts({ url: 'https://x.com/fuji/status/1' }, 'p1:日本,p4:,p5:')
  console.log('Quote authors, reply context, independent scope choices and live column filtering passed')

  // Delay the first author even though a later match is already cached.
  const home = { ...makeColumn(account, 'home', { ...defaults, refreshSeconds: 60 }), filter: defaultsAfter }
  deck.columns = [home]
  await app.evaluate(() => {
    globalThis.hold = {}
  })
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()
  await page.waitForSelector('#web-' + home.id)
  const waiting = (handle) =>
    until(() => app.evaluate((_, h) => !!globalThis.hold[h], handle), 'Missing lookup for ' + handle, 20000)
  const release = (handle) => app.evaluate((_, h) => globalThis.hold[h](), handle)
  const frame = (command = '') =>
    app.evaluate(async (_, command) => {
      const host = globalThis.testDeck.contentView.children.find(
        (v) =>
          v.getVisible() && v.getBounds().x >= 0 && v.children[0]?.webContents.getURL() === 'https://x.com/home',
      )
      if (!host) return null
      const wc = host.children[0].webContents
      try {
        return await wc.executeJavaScript(
          command ||
            `document.querySelector('[data-deck-cover]') ? null : [scrollY,document.querySelector('main').scrollTop,[...document.querySelectorAll('article')].find(el=>el.checkVisibility())?.id]`,
        )
      } catch (error) {
        // A reload can replace the native view during a read. Poll the
        // new frame, but never replay an action or ignore a live frame error.
        if (!command && !globalThis.testDeck.contentView.children.includes(host)) return null
        throw error
      }
    }, command)
  const atTop = (id) =>
    until(async () => (await frame())?.join() === '0,0,' + id, 'Expected ' + id + ' at the top')
  await waiting('skip')
  assert.equal(await frame(), null)
  await release('skip')
  await waiting('below')
  await atTop('p1')
  await release('below')
  await app.evaluate(() => {
    globalThis.reload = true
  })
  await page.evaluate((key) => window.deck.command(key, 'reload'), home.id)
  await waiting('fresh')
  assert.deepEqual(await frame(), [0, 0, 'p1'])
  await release('fresh')
  await atTop('p6')
  await frame('notice()')
  await waiting('latest')
  // Exceed the normal four-second compositor watchdog.
  await wait(4500)
  assert.equal(await frame(), null)
  assert.equal(await frame('!!document.querySelector("[data-deck-cover]")'), true)
  await release('latest')
  await atTop('p8')
  console.log('Filtered startup, hidden reload and delayed automatic update revealed the first match at the top')
  // Only the bookmarks column needs About data. X may wait for a visible
  // viewport to mount the timeline, even in a newly created Home column.
  state.prefs.hideAds = true
  state.prefs.pageZoom = 90
  deck.columns = [col('home'), { ...col('bookmarks'), filter: defaultsAfter }]
  const second = state.decks[1]
  second.columns = []
  await app.evaluate(({ session }, other) => {
    globalThis.waitForHome = true
    session.fromPartition('persist:deck-' + other).protocol.handle(
      'https',
      () =>
        new Response('<!doctype html><main><div role="progressbar">Loading</div></main>', {
          headers: { 'content-type': 'text/html' },
        }),
    )
  }, other.id)
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()
  await page.waitForSelector('#web-' + deck.columns[0].id)
  await page.evaluate((id) => window.deck.capabilities.desktop.openDeck(id), second.id)
  const added = makeColumn(other, 'home', defaults)
  // Playwright reports native X views as windows as well.
  const otherPage = () => app.windows().find((w) => w !== page && w.url().startsWith('file:'))
  await until(() => otherPage()?.locator('.app').count(), 'Second deck did not open')
  assert.ok(
    await otherPage().evaluate(
      ([id, column]) => window.deck.change(id, { type: 'add-column', column }),
      [second.id, added],
    ),
  )
  const homes = (js) =>
    app.evaluate(
      ({ BrowserWindow }, js) =>
        Promise.all(
          BrowserWindow.getAllWindows().flatMap((w) =>
            w.contentView.children
              .filter(
                (host) =>
                  host.getVisible() &&
                  host.getBounds().x >= 0 &&
                  host.children[0]?.webContents.getURL() === 'https://x.com/home',
              )
              .map((host) => {
                const wc = host.children[0].webContents
                return wc
                  .executeJavaScript(js)
                  .then((visible) => visible && Math.round(wc.getZoomFactor() * 100) === 90)
              }),
          ),
        ),
      js,
    )
  await until(
    async () =>
      (await homes('document.querySelector("[role=progressbar]")?.checkVisibility()')).join() === 'true,true',
    'Ad hiding blocked the initial Home view in an existing or new deck',
  )
  await waiting('slow')
  await homes(`document.querySelector('main').innerHTML =
    '<style>body{height:3000px;overflow-anchor:none}</style>' +
    '<div data-testid="placementTracking"><article data-testid="tweet" id="ad">Ad</article></div>' +
    '<article data-testid="tweet" id="normal">Post</article>'; scrollTo(0, 175)`)
  await until(
    async () =>
      (
        await homes(
          'scrollY === 0 && document.querySelector("#normal")?.checkVisibility() && !document.querySelector("#ad")?.checkVisibility()',
        )
      ).join() === 'true,true',
    'Home did not show the first ordinary post while hiding the ad',
  )
  await release('slow')
  console.log('Both decks exposed Home during startup and filtered ads without waiting for the other column')

  // Reopening the shared Settings window from another deck changes its IPC sender.
  const work = otherPage()
  await button(page, '設定').click()
  const manager = await panelWindow(app, 'settings')
  const undoFrom = async (source, deck) => {
    await button(source, '設定').click()
    await until(
      async () => (await manager.evaluate(async () => (await window.deck.boot()).state.active)) === deck.id,
      'Settings did not switch to the new caller',
    )
    await button(manager.locator('.toast'), '元に戻す').click({ timeout: 3000 })
  }
  await button(manager, 'アカウント').click()
  await button(manager, '編集').first().click()
  await manager.getByRole('tab', { name: '保存済み検索' }).click()
  await button(manager.locator('.saved-searches'), '削除').last().click()
  await until(async () => (await saved()).profiles[0].searches.length === 1, 'Search was not removed')
  await undoFrom(work, second)
  await until(async () => (await saved()).profiles[0].searches.length === 2, 'Search was not restored')
  assert.deepEqual((await saved()).profiles[0].searches, searches)
  await manager.getByRole('tab', { name: 'タイルの標準設定' }).click()
  await button(manager, '個別設定のタイルの画像と絞り込みをこの設定に戻す').click()
  await until(async () => !(await saved()).decks[0].columns[1].filter, 'Filter was not cleared')
  await undoFrom(page, deck)
  const restored = async () => (await saved()).decks[0].columns[1].overrides.active.filter
  await until(restored, 'Filter was not restored')
  assert.deepEqual(await restored(), defaultsAfter)
  console.log('Saved searches and account filters survived Undo from a different deck')
} finally {
  await app.close()
}
