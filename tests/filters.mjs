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
  state.prefs = { ...state.prefs, pinSidebar: true, pinToolbar: true }
  const [deck] = state.decks
  const col = (kind) => makeColumn(account, kind, { ...defaults, refreshSeconds: 0 })
  deck.columns = [col('home'), col('bookmarks')]
  deck.columns[0].images = { shrink: false, blur: false }
  state.decks.push({ ...deck, id: id(), columns: [col('likes'), makeColumn(other, 'home', defaults)] })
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
  assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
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
  await button(settings, '標準に戻す').click()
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
  await button(settings, 'タイルの既定値').click()
  const filterBox = settings.locator('.timeline-filter')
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
  await editor.locator('dialog input').first().fill('テスト')
  const areas = await choices(settings, 0)
  await check(areas, '日本')
  await settings.getByRole('switch', { name: '投稿者の国・地域を表示' }).check()
  await expectPosts(left, 'p1:日本,p4:日本')
  await expectPosts(right, 'p1:日本,p4:日本')
  const defaultsAfter = (await saved()).prefs.defaults.filter
  assert.deepEqual(defaultsAfter, { regions: ['JP'], languages: ['ja'], showRegion: true })
  assert.equal((await saved()).decks[1].columns[0].filter, undefined)
  assert.deepEqual(columnDisplay(await saved(), (await saved()).decks[1].columns[0]).filter, defaultsAfter)
  assert.equal(await editor.locator('dialog input').first().inputValue(), 'テスト')
  const local = await choices(editor, 0)
  await local.getByRole('checkbox', { name: '日本', exact: true }).uncheck()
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
  const apply = (name) => button(settings.getByRole('region', { name, exact: true }), '全タイルに適用')
  const confirmation = settings.getByRole('dialog', { name: '全タイルに適用しますか？' })
  const overwrite = async (section) => {
    assert.ok((await confirmation.innerText()).includes(section))
    await button(confirmation, '上書きする').click()
  }
  const width = settings.getByPlaceholder('300–1600')
  await width.fill('299')
  assert.ok(await apply('表示').isDisabled())
  await width.fill('401')
  const interval = settings.locator('#refresh-seconds')
  await interval.fill('2')
  assert.ok(await apply('自動更新').isDisabled())
  await interval.fill('90')
  const tiles = async () => (await saved()).decks.flatMap((d) => d.columns)
  const original = await tiles()
  assert.deepEqual(
    original.map((c) => c.width),
    [0, 0, 0, 0],
  )
  await apply('表示').click()
  assert.ok(await button(confirmation, 'キャンセル').evaluate((el) => el === document.activeElement))
  await settings.keyboard.press('Escape')
  await confirmation.waitFor({ state: 'hidden' })
  assert.deepEqual(await tiles(), original)
  await apply('表示').click()
  await overwrite('表示')
  await until(async () => (await tiles()).every((c) => c.width === 401), 'Display defaults missed a deck')
  assert.deepEqual(
    await tiles(),
    original.map((c) => ({ ...c, width: 401 })),
  )
  await apply('自動更新').click()
  await overwrite('自動更新間隔')
  await until(async () => (await tiles()).every((c) => c.refreshSeconds === 90), 'Refresh interval missed a deck')
  assert.deepEqual(
    await tiles(),
    original.map((c) => ({ ...c, width: 401, refreshSeconds: 90 })),
  )
  await button(filterBox, '全タイルに適用').click()
  await button(confirmation, 'キャンセル').click()
  assert.deepEqual((await tiles())[0].filter, original[0].filter)
  await button(filterBox, '全タイルに適用').click()
  await overwrite('国・地域と言語')
  await expectPosts(left, all)
  assert.equal((await saved()).decks[0].columns[0].filter, undefined)
  await button(settings, 'アカウント').click()
  await button(settings, '編集').first().click()
  const accountDialog = settings.getByRole('dialog', { name: '@fixture の全タイルに適用しますか？', exact: true })
  const applyAccount = async (section, label) => {
    await button(section, 'このアカウントの全タイルに適用').click()
    assert.ok((await accountDialog.innerText()).includes(label))
    await button(accountDialog, '上書きする').click()
  }
  const displaySection = settings.getByRole('region', { name: '表示', exact: true })
  const refreshSection = settings.getByRole('region', { name: '自動更新', exact: true })
  await width.fill('416')
  await interval.fill('95')
  await until(async () => (await saved()).profiles[0].refreshSeconds === 95, 'Account defaults not saved')
  assert.ok((await tiles()).every((tile) => tile.width === 401 && tile.refreshSeconds === 90))
  await applyAccount(displaySection, '表示')
  await applyAccount(refreshSection, '自動更新')
  await until(async () => (await tiles())[0].refreshSeconds === 95, 'Account refresh not applied')
  assert.deepEqual(
    (await tiles()).map((c) => [c.width, c.refreshSeconds]),
    [
      [416, 95],
      [416, 95],
      [416, 95],
      [401, 90],
    ],
  )
  const language = await choices(settings, 1)
  await check(language, '英語')
  await button(filterBox, 'このアカウントの全タイルに適用').click()
  await button(accountDialog, 'キャンセル').click()
  assert.deepEqual((await saved()).profiles[0].filter.languages, ['en'])
  assert.ok(await language.getByRole('checkbox', { name: '英語', exact: true }).isChecked())
  await applyAccount(filterBox, '国・地域と言語')
  await expectPosts(left, 'p3:')
  await expectPosts(right, 'p3:')
  const after = await saved()
  assert.deepEqual(after.profiles[0].filter.languages, ['en'])
  assert.deepEqual(after.prefs.defaults.filter.languages, [])
  assert.deepEqual(
    after.decks[1].columns.map((c) => columnDisplay(after, c).filter.languages),
    [['en'], []],
  )
  assert.equal(makeColumn(after.profiles[0], 'home', after.prefs.defaults).filter, undefined)
  await button(filterBox, '「タイルの既定値」に戻す').click()
  await applyAccount(filterBox, '国・地域と言語')
  await expectPosts(left, all)
  assert.equal((await saved()).profiles[0].filter, undefined)
  const images = settings.locator('.image-settings')
  const shrink = images.getByRole('switch', { name: '画像を縮小' })
  const blur = images.getByRole('switch', { name: '画像をぼかす' })
  assert.ok(!(await blur.isChecked()) && !(await shrink.isChecked()))
  await blur.check()
  await button(images, 'このアカウントの全タイルに適用').click()
  await accountDialog.waitFor()
  await settings.keyboard.press('Escape')
  await accountDialog.waitFor({ state: 'hidden' })
  assert.ok((await saved()).profiles[0].images.blur)
  assert.ok(await blur.isChecked())
  assert.equal((await tiles())[0].images.blur, false)
  await applyAccount(images, '添付画像')
  await until(async () => !(await tiles())[0].images, 'Account image settings did not replace tile override')
  const scoped = await saved()
  assert.deepEqual(
    scoped.decks[1].columns.map((c) => columnDisplay(scoped, c).images?.blur),
    [true, undefined],
  )
  await button(settings, '保存').click()
  await button(settings, 'タイルの既定値').click()
  const resetAccounts = button(displaySection, '全アカウントの既定値に適用')
  const accountDefaults = settings.getByRole('dialog', { name: '全アカウントの既定値に適用しますか？' })
  await resetAccounts.click()
  await button(accountDefaults, 'キャンセル').click()
  assert.equal((await saved()).profiles[0].display.width, 416)
  await resetAccounts.click()
  await button(accountDefaults, '上書きする').click()
  await until(async () => !(await saved()).profiles[0].display, 'Account display override not cleared')
  assert.equal((await saved()).profiles[0].refreshSeconds, 95)
  assert.deepEqual(
    await tiles(),
    scoped.decks.flatMap((d) => d.columns),
  )
  await shrink.check()
  await until(async () => (await saved()).prefs.defaults.images?.shrink, 'Missing image default')
  const before = await saved()
  assert.equal(columnDisplay(before, before.decks[0].columns[0]).images.blur, true)
  assert.equal(columnDisplay(before, before.decks[1].columns[1]).images.shrink, true)
  await button(images, '全タイルに適用').click()
  await overwrite('添付画像')
  await until(async () => !(await saved()).profiles[0].images, 'Account image setting not cleared')
  const overrides = await saved()
  assert.ok(
    overrides.decks.every((d) =>
      d.columns.every(
        (c) => columnDisplay(overrides, c).images.shrink && !columnDisplay(overrides, c).images.blur,
      ),
    ),
  )
  assert.deepEqual(
    overrides.decks[1].columns.map((c) => c.filter),
    scoped.decks[1].columns.map((c) => c.filter),
  )
  console.log('Image defaults, per-account image settings and scoped overwrites passed')
  console.log(
    'Region and post language filters, shared lookups, defaults, open editor and all-deck overwrite passed',
  )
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
  await check(countries, '日本')
  await check(countries, 'アメリカ合衆国')
  await button(rules, '引用').click()
  assert.equal(await countries.getByRole('checkbox').count(), 2)
  await check(countries, '日本')
  await rules.getByRole('switch', { name: '投稿者の国・地域を表示' }).check()
  const languages = await choices(rules, 1)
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
  assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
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
  assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
  await page.reload()
  await page.waitForSelector('#web-' + deck.columns[0].id)
  await page.evaluate((id) => window.deck.navigate(id, true), second.id)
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
} finally {
  await app.close()
}
