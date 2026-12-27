import { executablePath } from './executable.mjs'
// Real Electron views and isolated sessions, with all X traffic served by a local fixture.
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import { capturePicker } from './auth-picker.mjs'
import {
  closePanel,
  paintHiddenWindow,
  panelClick,
  panelSwitch,
  panelWindow,
  setIdleSeconds,
  until,
} from './windows.mjs'
import { showTitleBar } from './titlebar.mjs'
import { testMedia } from './media.mjs'
import { setTimeout as wait } from 'node:timers/promises'
const dir = await mkdtemp(path.resolve('.test-views-'))
console.log('Profile:', dir)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
  env,
  timeout: 24000,
})
try {
  await setIdleSeconds(app, 0)
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  const extension = path.join(dir, 'extensions', 'fixture')
  await mkdir(extension, { recursive: true })
  await writeFile(
    path.join(extension, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Test extension',
      version: '1.0.0',
      content_scripts: [{ matches: ['https://x.com/*'], js: ['test.js'] }],
    }),
  )
  await writeFile(path.join(extension, 'test.js'), 'document.documentElement.setAttribute("data-extension","ok")')
  await app.evaluate(({ app, Menu, clipboard, shell }) => {
    // Inspect the actual native menu without touching the OS clipboard or opening a browser.
    const copy = (text) => {
      globalThis.copied = text
    }
    const open = async (url) => {
      globalThis.opened = url
    }
    clipboard.writeText = copy
    shell.openExternal = open
    if (clipboard.writeText !== copy || shell.openExternal !== open) throw Error('Failed to isolate menu tests')
    Menu.prototype.popup = function () {
      globalThis.testMenu = this
      this.emit('menu-will-show')
    }
    let i = 0
    let offline = true
    app.on('session-created', (ses) => {
      let handle
      ses.protocol.handle('https', async (req) => {
        const url = new URL(req.url)
        if (
          url.href === 'https://pbs.twimg.com/profile_images/1/avatar.png' ||
          url.href === 'https://pbs.twimg.com/ext_tw_video_thumb/9900/preview.jpg'
        )
          return new Response(
            Buffer.from(
              'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
              'base64',
            ),
            { headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' } },
          )
        if (url.hostname !== 'x.com') return new Response('Denied', { status: 403 })
        handle ??= 'demo_' + ++i
        if (offline && handle === 'demo_1' && url.pathname === '/i/flow/login') {
          offline = false
          return Response.error()
        }
        if (handle === 'demo_1' && url.pathname === '/i/flow/login')
          return new Response(
            `<!doctype html><meta charset="utf-8"><h1>セキュリティキーまたはパスキーを使用</h1>
           <button>セキュリティキー</button><button>パスキー</button>
           <button onclick="this.hidden=true;document.querySelector('section').hidden=false">別の方法の2要素認証を選択してください</button>
           <section hidden><button onclick="location.href='/home'">認証アプリ</button>
           <button>ショートメール（SMS）</button><button>バックアップコード</button>
           <button disabled>パスワードでログイン</button></section>`,
            { headers: { 'content-type': 'text/html' } },
          )
        if (url.pathname.startsWith('/i/api/')) return new Response('ok')
        const reload = url.pathname === '/home' && globalThis.testReload
        if (reload) {
          globalThis.testReload = ''
          if (reload === 'fail') return new Response('Service unavailable', { status: 503 })
          await new Promise((resolve) => {
            globalThis.completeRequest = resolve
          })
        }
        return new Response(
          `<!doctype html><title>Timeline</title><meta charset="utf-8">
        <style>body{height:2000px}[data-testid=primaryColumn]{border-inline:1px solid gray}</style><header role="banner">
        <a data-testid="AppTabBar_Profile_Link" href="/${handle}">Profile</a>
        <a data-testid="AppTabBar_Home_Link" onclick="document.body.dataset.newPosts='yes';fetch('/i/api/graphql/fixture/HomeLatestTimeline')">Home</a></header>
        <main><div data-testid="primaryColumn">
        <header data-testid="TopNavBar"><h2 role="heading">Page header</h2></header>
        <div class="home-tools" style="position:sticky;top:0"><nav><div role="tablist">おすすめ</div></nav>
          <div><button aria-label="タイムラインを追加">タイムライン追加</button></div></div>
        <div data-testid="tweetTextarea_0">What's happening?</div>
        <input placeholder="Search"><article data-testid="tweet"><header>Author</header><a href="/${handle}/status/123"><time datetime="2026-01-01T00:00:00Z">Jan 1</time></a>
        <div data-testid="tweetText">今朝の<span>東京 &amp; 海</span><img alt="☀️"></div>
        <button data-testid="like" onclick="this.textContent='Liked'">Like</button>
        <div data-testid="tweetPhoto"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E"></div></article>
        <button data-testid="tweetButton" onclick="window.finishPost=()=>history.pushState({},'', '/home')">Post</button></div></main>
        ${reload ? '<script>window.pendingPost=document.querySelector("article");pendingPost.remove()</script>' : ''}`,
          { headers: { 'content-type': 'text/html' } },
        )
      })
    })
  })
  const click = async (name) => {
    if (name === 'タイル設定' || name === '再読み込み') {
      const column = page.locator('.column').first()
      await showTitleBar(column)
      const button = column.locator('.col-head').getByRole('button', { name, exact: true })
      await button.hover()
      return button.click()
    }
    if (['X にログイン', '設定', 'アカウント', 'タイルに追加'].includes(name))
      return page.getByRole('button', { name, exact: true }).first().click()
    if (['閉じる', '適用', '削除'].includes(name)) return closePanel(app, name)
    return panelClick(app, name)
  }
  async function guest(part, code, n = 0) {
    return app.evaluate(
      async ({ webContents }, [part, code, n]) => {
        const wc = webContents.getAllWebContents().filter((w) => w.getURL().startsWith('https://x.com/' + part))[n]
        if (!wc || wc.isLoading()) return null
        try {
          return await wc.executeJavaScript(code)
        } catch (error) {
          // Switching the search account replaces the page during a read. Poll the new page instead.
          if (/Render frame was disposed/.test(String(error))) return null
          throw error
        }
      },
      [part, code, n],
    )
  }
  // On a small runner display the default window fills the work area.
  // Maximized windows intentionally keep their toolbar visible (desktop.mjs).
  // Give the auto-hide tests a normal window and wait for the renderer resize.
  const size = { width: 1360, height: 780 }
  const initialWindow = await app.evaluate(({ BrowserWindow, screen }, size) => {
    const win = globalThis.testDeck
    const area = screen.getPrimaryDisplay().workArea
    const bounds = win.getBounds()
    if (win.isMaximized()) win.unmaximize()
    if (process.platform === 'darwin') {
      win.setPosition(area.x + 16, area.y + 16)
      win.setContentSize(size.width, size.height)
    } else win.setBounds({ x: area.x + 16, y: area.y + 16, ...size })
    return { bounds, area }
  }, size)
  console.log('Initial window and work area', initialWindow)
  await page.waitForFunction(
    ({ width, height }) =>
      innerWidth === width && innerHeight === height && !!document.querySelector('.app:not(.maximized)'),
    size,
  )
  if (process.platform === 'win32') {
    assert.ok(await app.evaluate(({ BrowserWindow }) => globalThis.testDeck.isWindowMessageHooked(0x218)))
  }
  await page.keyboard.press('F9')
  await page.getByRole('button', { name: '操作バーを自動で隠す' }).click()
  await page.keyboard.press('F10')
  await click('X にログイン')
  const login = await panelWindow(app, 'login')
  await login.getByText('インターネット接続を確認してください').waitFor()
  assert.equal(await login.getByRole('button', { name: /再読み込み|別のログイン方法/ }).count(), 0)
  await login.getByRole('button', { name: '再試行' }).click()
  await click('X で他の認証方法を表示')
  await login.locator('button[data-auth=app]').waitFor()
  await capturePicker(app, login, path.join(dir, 'auth-options.png'))
  assert.deepEqual(await login.locator('[data-auth]').allTextContents(), [
    '認証アプリ',
    'ショートメール（SMS）',
    'バックアップコード',
  ])
  await click('X の画面に戻る')
  await click('別のログイン方法')
  await click('認証アプリ')
  await panelClick(app, '設定を完了', 'login')
  await until(() => login.isClosed(), 'Account setup did not close')
  await page.locator('.surface > .empty').waitFor()
  assert.equal(await page.locator('.column').count(), 0)
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  const savedState = () => page.evaluate(async () => (await window.deck.boot()).state)
  const firstAccount = await savedState()
  assert.equal(firstAccount.profiles[0].handle, 'demo_1')
  assert.deepEqual(firstAccount.decks[0].columns, [])
  await page.locator('.empty').getByRole('button', { name: 'タイルを追加' }).click()
  await closePanel(app, 'ホーム', 'add')
  await page.mouse.move(180, 200)
  console.log('Alternate authentication uses only enabled X options; login state survives the picker')
  await until(() => guest('home', '!!document.querySelector("header")'), 'No home timeline')
  assert.equal(await page.locator('.column').count(), 1)
  assert.deepEqual(await guest('home', '[typeof window.deck,typeof require,typeof process]'), [
    'undefined',
    'undefined',
    'undefined',
  ])
  assert.equal(await guest('home', 'document.documentElement.dataset.extension'), 'ok')
  const viewport = () =>
    app.evaluate(({ BrowserWindow }) => {
      const host = globalThis.testDeck.contentView.children.find((h) => h.getVisible())
      if (!host) return null
      const box = host.children[0].getBounds()
      return { width: box.width, height: box.height, clip: -box.y, top: host.getBounds().y + box.y }
    })
  await page.waitForSelector('.app.quiet')
  assert.deepEqual(await page.evaluate(() => ({ width: innerWidth, height: innerHeight })), size)
  await until(async () => (await viewport())?.clip === 3, 'Countdown should only cover 3 px')
  const normal = await viewport()
  const moveInView = (...positions) =>
    app.evaluate(({ BrowserWindow }, ys) => {
      const hosts = globalThis.testDeck.contentView.children.filter((h) => h.getVisible())
      const wc = hosts.sort((a, b) => a.getBounds().x - b.getBounds().x)[0].children[0].webContents
      for (const y of ys) wc.sendInputEvent({ type: 'mouseMove', x: 120, y })
    }, positions)
  const progress = page.locator('.column > .reload-progress').first()
  async function visibleProgress() {
    const rect = await progress.boundingBox()
    assert.equal(rect.height, 3)
    assert.equal(rect.y, (await page.locator('.column').first().boundingBox()).y)
    // Verify the painted line, including when the home timer reaches zero under the pointer.
    await until(
      () =>
        app.evaluate(async ({ BrowserWindow }, rect) => {
          const win = globalThis.testDeck
          const image = await win.capturePage({
            x: Math.round(rect.x) + 8,
            y: Math.round(rect.y),
            width: 8,
            height: 6,
          })
          const pixels = image.toBitmap()
          const bg = pixels.length - 4
          const stride = pixels.length / image.getSize().height
          return [0, stride, 2 * stride].every(
            (i) => pixels[i] - pixels[bg] > 15 && pixels[i + 1] > pixels[bg + 1],
          )
        }, rect),
      'Countdown line was invisible with the title bar hidden',
    )
  }
  await visibleProgress()
  // A native view can receive the mouse even when the page consumes the DOM event.
  await guest('home', 'window.addEventListener("pointermove", e => e.stopImmediatePropagation(), true)')
  // Only the strip outside the columns reveals the application toolbar.
  await page.mouse.move(150, 10)
  await page.waitForSelector('.app.tools-open', { timeout: 1600 })
  await page.mouse.move(180, 200)
  await page.waitForSelector('.app.quiet', { timeout: 1600 })
  assert.equal(await page.locator('.topbar').isVisible(), false)
  // The shell and the native timeline have independent test pointers.
  // Leave Playwright's physical pointer in the body: if it stays at y=10,
  // Chromium can re-enter the toolbar trigger as soon as it reappears.
  // Deliver just the entry here, then require the native move alone to hide it.
  await page.locator('.reveal-tools').dispatchEvent('pointermove', {
    pointerType: 'mouse',
    clientX: 150,
    clientY: 10,
  })
  await page.waitForSelector('.app.tools-open', { timeout: 1600 })
  await wait(450)
  assert.deepEqual(await viewport(), normal)
  assert.equal(await page.locator('.topbar').isVisible(), true)
  await moveInView(110)
  await page.waitForSelector('.app.quiet', { timeout: 1600 })
  assert.deepEqual(await viewport(), normal)
  await page.evaluate(() => {
    window.edges = []
    window.stopEdges = window.deck.onSignal(({ type, value }) => {
      if (type === 'edge') window.edges.push(value.split(':')[0])
    })
  })
  await moveInView(20, 90)
  await until(() => page.evaluate(() => window.edges.includes('body')), 'Fast pass did not reach the body')
  await wait(380)
  assert.deepEqual(await viewport(), normal)
  await moveInView(20)
  await until(async () => (await viewport())?.clip === 44, 'Native view covered the title bar')
  const edges = await page.evaluate(() => {
    window.stopEdges()
    return window.edges.slice(0, 3)
  })
  assert.deepEqual(edges, ['title', 'body', 'title'], 'Native pointer sequence was interrupted')
  assert.deepEqual(await viewport(), { ...normal, clip: 44 })
  const leaveTitle = () =>
    page
      .locator('.col-head')
      .first()
      .dispatchEvent('pointerout', { clientX: 80, clientY: normal.top + 22 })
  // A covering window receives the pointer while its coordinates still fall inside the title.
  await leaveTitle()
  await until(async () => (await viewport())?.clip === 3, 'Covered title stayed open')
  await moveInView(90, 20)
  await until(async () => (await viewport())?.clip === 44, 'Title did not reopen')
  await page.mouse.move(80, normal.top + 22)
  // The native/renderer handoff may report a leave inside the same title.
  await leaveTitle()
  await moveInView(9)
  await wait(350)
  assert.deepEqual(await viewport(), { ...normal, clip: 44 })
  const withTitle = await progress.boundingBox()
  assert.equal(withTitle.height, 3)
  assert.equal(withTitle.y + withTitle.height, normal.top + 44)
  await page.mouse.move(180, 200)
  await until(async () => (await viewport())?.clip === 3, 'Title bar did not retract')
  await visibleProgress()
  assert.deepEqual(
    await guest(
      'home',
      '[innerWidth-document.documentElement.clientWidth,getComputedStyle(document.querySelector("[data-testid=primaryColumn]")).borderLeftWidth]',
    ),
    [0, '0px'],
  )
  await guest('home', 'window.scrollTo(0,120)')
  await until(
    () => guest('home', 'document.querySelector(".deck-scroll-y")?.hidden===false'),
    'Scroll overlay missing',
  )
  await guest('home', 'window.scrollTo(0,0)')
  await until(
    () => guest('home', 'document.querySelector(".deck-scroll-y")?.hidden===true'),
    'Scroll overlay stuck',
  )
  console.log('Native column: stable viewport, countdown, transient title and scrollbar')
  const more = await guest(
    'home',
    `(() => {
      const next = document.querySelector('article')
      const post = document.createElement('article')
      post.id = 'long-post'
      post.innerHTML = '<div data-testid="tweetText">本文</div><button data-testid="tweet-text-show-more-link">さらに表示</button>'
      next.before(post)
      const button = post.querySelector('button')
      button.onclick = () => button.replaceWith('続き'.repeat(500))
      const row = next.getBoundingClientRect()
      document.documentElement.dispatchEvent(new MouseEvent('mouseenter', {clientX: row.left+10, clientY: row.top+10}))
      const rect = button.getBoundingClientRect()
      return {x: Math.round(rect.left+5), y: Math.round(rect.top+5), top: post.getBoundingClientRect().top}
    })()`,
  )
  await app.evaluate(({ webContents }, { x, y }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
  }, more)
  await until(
    () => guest('home', 'document.querySelector("#long-post").textContent.includes("続き")'),
    'Post did not expand',
  )
  assert.equal(await guest('home', 'document.querySelector("#long-post").getBoundingClientRect().top'), more.top)
  await guest('home', 'document.querySelector("#long-post").remove()')
  console.log('Expanding a long post preserved its reading position')
  // The response can mutate the live timeline in the very task that receives the pointer.
  await guest(
    'home',
    `(() => {
    const post = document.querySelector('article')
    document.documentElement.style.overflowAnchor = 'none'
    window.beforeAnchor = post.getBoundingClientRect().top
    document.documentElement.dispatchEvent(new MouseEvent('mouseenter'))
    const row = document.createElement('div')
    row.id = 'incoming'
    row.style.height = '130px'
    post.before(row)
    post.replaceWith(post.cloneNode(true))
  })()`,
  )
  await until(
    () =>
      guest(
        'home',
        'scrollY===130 && Math.abs(document.querySelector("article").getBoundingClientRect().top-window.beforeAnchor)<1',
      ),
    'Incoming posts displaced the post under the pointer',
  )
  // A hidden guest can defer the scroll event even after scrollY has changed.
  // Let the reader anchor follow this first scroll before testing the next wheel.
  await guest(
    'home',
    `window.initialScrollHandled = false
    window.addEventListener('scroll', () => { window.initialScrollHandled = true }, { once: true })
    window.scrollBy(0,25)`,
  )
  await until(() => guest('home', 'window.initialScrollHandled'), 'Initial scroll event did not reach the guest')
  assert.equal(await guest('home', 'scrollY'), 155)
  // Change the layout after the wheel moves the page but before its scroll event.
  for (const [height, reset] of [
    [170, false],
    [130, false],
    [205, true],
  ]) {
    const movement = await guest(
      'home',
      `(async () => {
        const post = document.querySelector('article')
        const before = post.getBoundingClientRect().top
        const row = document.getElementById('incoming')
        const next = row.cloneNode()
        next.style.height = '${height}px'
        window.dispatchEvent(new WheelEvent('wheel', { deltaY: 25 }))
        window.scrollBy(0, 25)
        row.replaceWith(next)
        if (${reset}) window.scrollTo(0, 75)
        await new Promise(requestAnimationFrame)
        return before - post.getBoundingClientRect().top
      })()`,
    )
    assert.equal(movement, 25, `Wheel movement lost when the incoming row changed to ${height}px`)
  }
  // A late media layout can also reset the offset after the reader has scrolled.
  const lateShift = await guest(
    'home',
    `(async () => {
      const post = document.querySelector('article')
      const before = post.getBoundingClientRect().top
      document.getElementById('incoming').style.height = '265px'
      window.scrollTo(0, 60)
      await new Promise(requestAnimationFrame)
      return post.getBoundingClientRect().top - before
    })()`,
  )
  assert.equal(lateShift, 0, 'A delayed reflow scrolled back above the reading position')
  await guest(
    'home',
    `document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))
    document.getElementById("incoming").remove()
    document.documentElement.style.overflowAnchor = ''
    window.scrollTo(0,0)`,
  )
  await wait(250)
  console.log('In-flight insertion preserved the post and allowed manual scrolling')
  const menu = async (selected, selector = '[data-testid=tweetText] span', expectMenu = true) => {
    await app.evaluate(
      async ({ webContents }, [select, target]) => {
        globalThis.testMenu?.emit('menu-will-close')
        globalThis.testMenu = undefined
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
        const pos = await wc.executeJavaScript(`(() => {
        const span = document.querySelector(${JSON.stringify(target)})
        window.getSelection().removeAllRanges()
        if (${select}) window.getSelection().selectAllChildren(span)
        const r = span.getBoundingClientRect()
        return {x:Math.round(r.left+5),y:Math.round(r.top+r.height/2)}
      })()`)
        for (const type of ['mouseDown', 'mouseUp'])
          wc.sendInputEvent({ type, ...pos, button: 'right', clickCount: 1 })
      },
      [selected, selector],
    )
    if (!expectMenu) {
      await wait(250)
      assert.equal(await app.evaluate(() => !!globalThis.testMenu), false, selector)
      return
    }
    await until(() => app.evaluate(() => !!globalThis.testMenu), 'Post menu was not shown on ' + selector, 4000)
    return app.evaluate(() =>
      globalThis.testMenu.items.map((i) =>
        i.submenu ? [i.label, ...i.submenu.items.map((j) => j.label)] : i.label,
      ),
    )
  }
  // Follow the labels down the submenus and click the last one.
  const menuClick = (...labels) =>
    app.evaluate((_, labels) => {
      let menu = globalThis.testMenu
      for (const label of labels) {
        const item = menu.items.find((i) => i.label === label)
        if (!item) throw Error('No menu item ' + label)
        if (item.submenu) menu = item.submenu
        else item.click()
      }
      globalThis.testMenu.emit('menu-will-close')
    }, labels)
  const postLink = 'ポストのリンクをコピー'
  const copyBody = '本文をコピー'
  const openPost = 'ポストを開く'
  const openLink = 'リンクを開く'
  const openImage = '画像を開く'
  const ofAuthor = ['', '@demo_1 のポストを検索', '@demo_1 をタイルで開く']
  // A single target lists its places at once. Several targets each get their own submenu.
  const elsewhere = '別の場所で開く'
  const postItems = [
    ...[openPost, [elsewhere, 'Webタイル', '隣に新しいWebタイル'], ''],
    ...[postLink, copyBody, ...ofAuthor],
  ]
  const selectedItems = [
    ...['コピー', 'Xで検索', 'Webで検索', '検索タイルを追加', '禁止ワードに追加…', ''],
    ...[openPost, [elsewhere, 'Web検索', 'ポスト'], ''],
    ...[postLink, copyBody, ...ofAuthor],
  ]
  const permalink = await guest('home', 'document.querySelector("article time").closest("a").href')
  const opened = async (label, expected) => {
    await app.evaluate(() => {
      globalThis.opened = undefined
    })
    await menuClick(label)
    assert.equal(await app.evaluate(() => globalThis.opened), expected)
  }
  await page.waitForSelector('.app.quiet')
  assert.deepEqual(await menu(false, 'input[placeholder=Search]'), [
    '切り取り',
    'コピー',
    '貼り付け',
    '',
    'すべて選択',
  ])
  assert.deepEqual(await menu(false), postItems)
  await page.waitForSelector('.app.tools-open .topbar')
  assert.deepEqual(await viewport(), normal)
  await menuClick(copyBody)
  await page.waitForSelector('.app.quiet')
  assert.equal(await app.evaluate(() => globalThis.copied), '今朝の東京 & 海☀️')
  await opened(openPost, permalink)
  assert.deepEqual(await menu(false, 'article time'), postItems)
  await opened(openPost, permalink)
  await guest('home', 'document.cookie = "viewer=timeline; path=/"')
  assert.deepEqual(await menu(false, 'article time'), postItems)
  await menuClick(elsewhere, 'Webタイル')
  await page.locator('.web-column').waitFor()
  const postPath = new URL(permalink).pathname.slice(1)
  await until(() => guest(postPath, 'document.readyState === "complete"'), 'Browser tile did not load the post')
  assert.match(await guest(postPath, 'document.cookie'), /\bviewer=timeline\b/)
  const withPost = await savedState()
  const postTile = withPost.decks[0].columns.find((c) => c.kind === 'web')
  assert.equal(postTile.profile, firstAccount.profiles[0].id)
  await page.evaluate(
    ([deck, id]) => window.deck.change(deck, { type: 'remove-column', id }),
    [withPost.active, postTile.id],
  )
  await page.locator('.web-column').waitFor({ state: 'detached' })
  await guest(
    'home',
    `(() => {
    const box=document.createElement('div')
    box.id='menu-fixture'
    box.innerHTML='<a href="/sample?q=one&amp;f=live"><span id="nested-link">link</span></a> '+
      '<img id="unlinked" width="42" height="26" src="https://pbs.twimg.com/media/photo?format=jpg&amp;name=large">'+
      '<a href="/sample/photo/1"><img id="linked" width="42" height="26" src="https://pbs.twimg.com/media/another"></a>'+
      '<a href="javascript:void(0)" id="no-web">invalid</a>'+
      '<div data-testid="quoteTweet"><a href="/quote/status/999"><time>Quote</time></a><div data-testid="tweetText">Other body</div></div>'+
      '<div data-testid="videoPlayer" id="movie">Video</div><button id="dismiss">Dismiss</button>'
    window.presses=0
    box.querySelector('#dismiss').onpointerdown=()=>window.presses++
    box.querySelector('#dismiss').onclick=()=>window.presses++
    document.querySelector("article").prepend(box)
  })()`,
  )
  const targets = (items) => items.filter((i) => !i || typeof i === 'object' || !i.startsWith('@'))
  const places = (...nouns) => [elsewhere, ...nouns]
  assert.deepEqual(targets(await menu(false, '#nested-link')), [
    ...[openPost, openLink, places('ポスト', 'リンク'), ''],
    ...[postLink, copyBody, 'リンクをコピー', ''],
  ])
  await opened(openLink, 'https://x.com/sample?q=one&f=live')
  const copyImage = ['画像をコピー', '画像を保存…', '画像のリンクをコピー']
  assert.deepEqual(targets(await menu(false, '#unlinked')), [
    ...[openPost, openImage, places('ポスト', '画像'), ''],
    ...[postLink, copyBody, ...copyImage, ''],
  ])
  await opened(openImage, 'https://pbs.twimg.com/media/photo?format=jpg&name=large')
  const linked = [
    ...[openPost, openLink, openImage, places('ポスト', 'リンク', '画像'), ''],
    ...[postLink, copyBody, 'リンクをコピー', ...copyImage, ''],
  ]
  assert.deepEqual(targets(await menu(false, '#linked')), linked)
  await opened(openLink, 'https://x.com/sample/photo/1')
  await opened(openImage, 'https://pbs.twimg.com/media/another')
  await opened(openPost, permalink)
  const preferBrowser = (preferredBrowser) =>
    page.evaluate(async (preferredBrowser) => {
      const { state } = await window.deck.boot()
      return window.deck.change(state.active, { type: 'preferences', patch: { preferredBrowser } })
    }, preferredBrowser)
  await preferBrowser('web')
  assert.deepEqual(targets(await menu(false, '#linked')), linked)
  await app.evaluate(() => {
    globalThis.opened = undefined
  })
  await menuClick(elsewhere, 'リンク', '外部ブラウザ')
  assert.equal(await app.evaluate(() => globalThis.opened), 'https://x.com/sample/photo/1')
  await preferBrowser('default')
  await menu(false, '#linked')
  await menuClick(copyBody)
  assert.equal(await app.evaluate(() => globalThis.copied), '今朝の東京 & 海☀️')
  assert.deepEqual(await menu(false, '#no-web'), postItems)
  assert.deepEqual(await menu(false, '#movie'), postItems)
  assert.deepEqual(await menu(false, '[data-testid=like]'), postItems)
  await app.evaluate(async ({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
    const { x, y } = await wc.executeJavaScript(
      'document.querySelector("#dismiss").getBoundingClientRect().toJSON()',
    )
    globalThis.outsideClick = () => {
      for (const type of ['mouseDown', 'mouseUp'])
        wc.sendInputEvent({ type, x: Math.round(x) + 5, y: Math.round(y) + 5, button: 'left', clickCount: 1 })
    }
    // Model a delayed Windows repost after the popup's event loop has unwound.
    globalThis.testMenu.emit('menu-will-close')
    await new Promise((resolve) => setTimeout(resolve, 100))
    globalThis.outsideClick()
  })
  await page.waitForSelector('.app.quiet')
  assert.equal(await guest('home', 'presses'), 0, 'The dismissing click reached the button')
  await app.evaluate(() => globalThis.outsideClick())
  await until(() => guest('home', 'presses===2'), 'The next click was suppressed')
  await guest('home', 'document.querySelector("#menu-fixture").remove()')
  assert.deepEqual(await menu(true), selectedItems)
  await menuClick('コピー')
  assert.equal(await app.evaluate(() => globalThis.copied), '東京 & 海')
  await menuClick(copyBody)
  assert.equal(await app.evaluate(() => globalThis.copied), '今朝の東京 & 海☀️')
  await menuClick('Webで検索')
  const web = new URL(await app.evaluate(() => globalThis.opened))
  assert.equal(web.origin, 'https://www.google.com')
  assert.equal(web.searchParams.get('q'), '東京 & 海')
  await menuClick('Xで検索')
  const searchPanel = await panelWindow(app, 'search')
  await searchPanel.waitForSelector('.search-form input')
  assert.deepEqual(await viewport(), normal)
  assert.equal(await searchPanel.locator('.search-form input').inputValue(), '東京 & 海')
  await until(
    () => guest('search', 'new URL(location.href).searchParams.get("q")==="東京 & 海"'),
    'Search URL missing',
  )
  await click('閉じる')
  await guest(
    'home',
    'window.getSelection().removeAllRanges();document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))',
  )
  console.log('Native post, link, image and selected-text menus opened only the intended destinations')
  const toggle = (name, on) => panelSwitch(app, name, on)
  const visible = (path, selector, shown) =>
    until(
      () => guest(path, `document.querySelector("${selector}")?.checkVisibility() === ${shown}`),
      `${path} expected ${selector} visibility to be ${shown}`,
    )
  await visible('home', 'header[role=banner]', false)
  await visible('home', '[data-testid=tweetTextarea_0]', false)
  for (const on of [true, false]) {
    await click('タイル設定')
    await toggle('X のサイドバー', on)
    await toggle('ホームの投稿ボックス', on)
    await toggle('X のページヘッダー', !on)
    await click('適用')
    await visible('home', 'header[role=banner]', on)
    await visible('home', '[data-testid=tweetTextarea_0]', on)
    await visible('home', '[data-testid=TopNavBar]', !on)
    await visible('home', '.home-tools', !on)
    await visible('home', '.home-tools :is(button, span)', !on)
    await visible('home', 'article header', true)
    if (on) {
      await guest(
        'home',
        `document.querySelector(".home-tools").outerHTML =
        '<div class="home-tools"><nav><div role="tablist">おすすめ</div></nav><div><span>タイムライン追加</span></div></div>';
        document.querySelector("article").insertAdjacentHTML("beforeend", "<span>タイムライン追加</span>")`,
      )
      await visible('home', '.home-tools', false)
      await visible('home', 'article span', true)
    }
  }
  await guest('home', 'history.pushState({}, "", "/notifications/mentions")')
  await visible('notifications/mentions', '[data-testid=TopNavBar]', true)
  await click('タイル設定')
  await toggle('X のページヘッダー', false)
  await click('適用')
  await visible('notifications/mentions', '[data-testid=TopNavBar]', false)
  await guest('notifications/mentions', 'history.pushState({}, "", "/i/lists/12345")')
  await visible('i/lists/12345', '[data-testid=TopNavBar]', false)
  await visible('i/lists/12345', 'article header', true)
  await click('タイル設定')
  await toggle('X のページヘッダー', true)
  await click('適用')
  await visible('i/lists/12345', '[data-testid=TopNavBar]', true)
  await visible('i/lists/12345', 'header[role=banner]', false)
  await guest('i/lists/12345', 'history.pushState({}, "", "/home")')
  await visible('home', '[data-testid=tweetTextarea_0]', false)
  console.log('Sidebar, composer and page header switches passed on home, mentions and lists')
  const checkBadge = async () => {
    const { width, height } = await page.locator('.drawer-account .badge').boundingBox()
    assert.deepEqual([width, height], [24, 24])
  }
  await page.locator('.drawer-edge').click()
  await page.waitForSelector('.drawer-open')
  await checkBadge()
  const initial = page.locator('.drawer-account span.badge')
  const portrait = page.locator('.drawer-account img.badge')
  await initial.waitFor()
  const avatarFixture = (name, part = 'home', handle = 'demo_1') =>
    guest(
      part,
      `(() => {
    const header = document.querySelector('header[role=banner]')
    header.querySelector('[data-testid=SideNav_AccountSwitcher_Button]')?.remove()
    header.insertAdjacentHTML('beforeend',
      '<div data-testid="SideNav_AccountSwitcher_Button"><div data-testid="UserAvatar-Container-${handle}">' +
      '<img src="https://pbs.twimg.com/profile_images/1/${name}.png"></div></div>')
  })()`,
    )
  await avatarFixture('avatar')
  await portrait.waitFor()
  await portrait.evaluate((image) => image.decode())
  await checkBadge()
  await avatarFixture('missing')
  await initial.waitFor()
  await checkBadge()
  console.log('Sidebar shows a round account image or a round initial when unavailable')
  await avatarFixture('avatar')
  await portrait.waitFor()
  const avatarSrc = await portrait.getAttribute('src')
  // Use a short configured interval so this pause spans a full refresh cycle.
  const field = async () => (await panelWindow(app, 'edit')).locator('#refresh-seconds')
  await click('タイル設定')
  assert.equal(await (await field()).inputValue(), '60')
  const accountButton = (win) =>
    win.getByRole('button', { name: 'アカウント', exact: true }).and(win.locator('[aria-haspopup="menu"]'))
  const editTile = await panelWindow(app, 'edit')
  assert.equal(await accountButton(editTile).locator('img.badge').getAttribute('src'), avatarSrc)
  await accountButton(editTile).click()
  assert.equal(await editTile.getByRole('menuitemradio', { checked: true }).count(), 1)
  await editTile.keyboard.press('End')
  assert.equal(await editTile.locator(':focus').innerText(), 'アカウントの管理')
  await editTile.keyboard.press('Enter')
  const management = await panelWindow(app, 'settings')
  await management.getByRole('heading', { name: '標準のアカウント' }).waitFor()
  await closePanel(app, '閉じる', 'settings')
  await (await field()).fill('8')
  await click('適用')
  // The pointer must stay off the captured Home frame when refresh resumes.
  await page.locator('.drawer-brand').hover()
  const fetchTimeline = () =>
    guest('home', 'fetch("/i/api/graphql/demo/HomeLatestTimeline").then(r=>r.text()).catch(()=>"paused")')
  const event = async (name) =>
    app.evaluate(({ BrowserWindow, powerMonitor }, name) => {
      if (['lock-screen', 'unlock-screen', 'suspend', 'resume'].includes(name)) powerMonitor.emit(name)
      else globalThis.testDeck.emit(name)
    }, name)
  assert.equal(await fetchTimeline(), 'ok')
  await event('minimize')
  await event('lock-screen')
  await event('restore')
  assert.equal(await fetchTimeline(), 'paused')
  await event('suspend')
  await event('unlock-screen')
  assert.equal(await fetchTimeline(), 'paused')
  await event('resume')
  assert.equal(await fetchTimeline(), 'ok')
  if (process.platform === 'win32') {
    // Send only to this deck, with the setting buffer in its own process.
    const display = (on) =>
      app.evaluate(({ app }, on) => {
        const k = process.mainModule.require(
          app.isPackaged ? process.resourcesPath + '/koffi.node' : app.getAppPath() + '/node_modules/koffi',
        )
        const send = k.load('user32.dll').func('intptr_t SendMessageW(void *, uint32_t, uintptr_t, const void *)')
        const hwnd = globalThis.testDeck.getNativeWindowHandle().readBigUInt64LE()
        const setting = Buffer.from('0ec2842b23addf4d93db05ffbd7efca50400000000000000', 'hex')
        setting.writeUInt32LE(Number(on), 20)
        send(hwnd, 0x218, 0x8013, setting)
      }, on)
    await display(false)
    assert.equal(await fetchTimeline(), 'paused')
    await display(true)
    assert.equal(await fetchTimeline(), 'ok')
    console.log('Windows display off and on paused and resumed timeline reads')
  }
  await event('hide')
  assert.equal(await fetchTimeline(), 'paused')
  assert.equal(
    await guest('home', 'fetch("/i/api/graphql/demo/CreateTweet",{method:"POST"}).then(r=>r.text())'),
    'ok',
  )
  assert.equal(
    await guest(
      'home',
      'fetch("/i/api/graphql/demo/SearchTimeline",{method:"POST"}).then(r=>r.text()).catch(()=>"paused")',
    ),
    'paused',
  )
  await guest('home', 'delete document.body.dataset.newPosts')
  await wait(9000)
  assert.equal(await guest('home', 'document.body.dataset.newPosts || ""'), '')
  await event('show')
  assert.equal(await fetchTimeline(), 'ok')
  await until(() => guest('home', 'document.body.dataset.newPosts==="yes"'), 'Refresh failed to resume', 15000)
  console.log('Timeline reads and automatic refresh paused and resumed across overlapping visibility events')
  await guest('home', 'localStorage.setItem("fixture","1")')
  await click('設定')
  await click('表示')
  const appearance = await panelWindow(app, 'settings')
  await appearance.locator('#post-size').fill('19')
  const siteFont = appearance.locator('#site-font')
  const postFont = () =>
    guest('home', 'getComputedStyle(document.querySelector("[data-testid=tweetText] span")).fontFamily')
  const originalFont = await postFont()
  await siteFont.selectOption('monospace')
  await until(async () => (await postFont()).includes('monospace'), 'Site font did not change')
  await siteFont.selectOption('')
  await until(async () => (await postFont()) === originalFont, 'Site font did not reset')
  // The first and last rows of a thread have stems in different places.
  // Check actual geometry, including recycled rows and a nested quote.
  await guest(
    'home',
    `(() => {
    const probe = document.createElement('section')
    probe.id = 'layout-probe'
    for (const kind of ['single','parent','middle','reply']) {
      const post = document.createElement('article')
      post.dataset.testid = 'tweet'
      const stem = '<div class="stem" style="width:2px;height:8px;margin-left:19px"></div>'
      post.innerHTML = (kind === 'reply' || kind === 'middle' ? stem : '') +
        '<div style="display:flex;width:300px;gap:8px">' +
        '<div><div data-testid="Tweet-User-Avatar" style="width:40px;height:40px"></div>' +
        (kind === 'parent' || kind === 'middle' ? stem : '') + '</div>' +
        '<div style="flex:1;min-width:0"><div data-testid="User-Name" style="height:21px">Name</div>' +
        '<div><div data-testid="tweetText">Sample</div></div>' +
        '<div data-testid="quoteTweet"><div><div data-testid="tweetText">Quote</div></div></div>'+
        '<div><div data-testid="card.wrapper">Link</div></div><div><div data-testid="tweetPhoto">Photo</div></div>'+
        '<div><div data-testid="videoPlayer">Video</div></div><div><div role="group">Actions</div></div></div></div>'
      probe.append(post)
    }
    document.querySelector('main').append(probe)
  })()`,
  )
  const measurements = `Array.from(document.querySelectorAll('#layout-probe article'), post => {
    const avatar = post.querySelector('[data-testid=Tweet-User-Avatar]').getBoundingClientRect()
    const [body, quote] = Array.from(post.querySelectorAll('[data-testid=tweetText]'), el => el.getBoundingClientRect())
    const attachments=Array.from(post.querySelectorAll('[data-testid="card.wrapper"],[data-testid=tweetPhoto],[data-testid=videoPlayer],[role=group]'),el=>el.getBoundingClientRect().left-avatar.left)
    const stems = Array.from(post.querySelectorAll('.stem'), el => {
      const line = el.getBoundingClientRect()
      return line.left + line.width / 2 - avatar.left
    })
    return [body.left-avatar.left,body.width,body.top-avatar.bottom,quote.left-avatar.left,...attachments,...stems]
  })`
  const indented = [48, 252, -19, 48, 48, 48, 48, 48]
  const wide = [0, 300, 5, 0, 0, 0, 0, 0]
  const half = [24, 276, 5, 24, 24, 24, 24, 24]
  const threadRows = [
    [...half, 12],
    [...half, 12, 12],
    [...wide, 12],
  ]
  const checkLayout = (expected) =>
    until(
      async () => JSON.stringify(await guest('home', measurements)) === JSON.stringify(expected),
      'Incorrect indent or avatar overlap',
    )
  await checkLayout([wide, ...threadRows])
  // desktop.mjs checks pointer activation of this switch. Exercise its
  // keyboard path while the embedded timeline is changing geometry.
  const wideSwitch = (await panelWindow(app, 'settings')).getByRole('switch', {
    name: 'ポストの文章をアイコンの下まで広げる',
  })
  await wideSwitch.waitFor()
  assert.ok(await wideSwitch.isChecked())
  await wideSwitch.press('Space')
  await until(async () => !(await wideSwitch.isChecked()), 'Could not turn off wide posts from keyboard')
  await checkLayout([indented, [...indented, 20], [...indented, 20, 20], [...indented, 20]])
  await wideSwitch.press('Space')
  await until(() => wideSwitch.isChecked(), 'Could not turn on wide posts from keyboard')
  await checkLayout([wide, ...threadRows])
  await guest(
    'home',
    'document.querySelector("#layout-probe [data-testid=Tweet-User-Avatar]").after(document.createElement("div"))',
  )
  await checkLayout([half, ...threadRows])
  await guest(
    'home',
    `(()=>{
    const post=document.querySelector('#layout-probe article')
    post.querySelector('[data-testid=Tweet-User-Avatar]').nextElementSibling.remove()
    post.querySelector('[data-testid=tweetText]').parentElement.remove()
    post.querySelector('[data-testid=quoteTweet]').remove()
    post.querySelector('[data-testid="card.wrapper"]').parentElement.remove()
  })()`,
  )
  await until(
    () =>
      guest(
        'home',
        `(()=>{
    const post=document.querySelector('#layout-probe article')
    const avatar=post.querySelector('[data-testid=Tweet-User-Avatar]').getBoundingClientRect()
    const photo=post.querySelector('[data-testid=tweetPhoto]').getBoundingClientRect()
    return avatar.left===photo.left && photo.top>=avatar.bottom+5
  })()`,
      ),
    'A media-only post overlapped its avatar',
  )
  await guest('home', 'document.querySelector("#layout-probe").remove()')
  await panelClick(app, 'フィルター', 'settings')
  const hideAds = 'タイムラインと返信欄の広告を非表示'
  assert.equal(
    await (await panelWindow(app, 'settings')).getByRole('switch', { name: hideAds }).isChecked(),
    false,
  )
  await guest(
    'home',
    `document.documentElement.lang='ja';document.querySelector("main").insertAdjacentHTML("beforeend",\`
    <section id="ads">
    <div data-testid="cellInnerDiv" id="paid"><div data-testid="placementTracking"><article data-testid="tweet">Brand</article></div></div>
    <article id="ordinary" data-testid="tweet"><div data-testid="User-Name"><span>Ad</span></div><div data-testid="tweetText"><span>広告</span></div></article>
    </section>\`)`,
  )
  await visible('home', '#paid', true)
  await toggle(hideAds, true)
  await visible('home', '#paid', false)
  await visible('home', '#ordinary', true)
  const thread = 'demo_1/status/526'
  await guest(
    'home',
    `history.pushState({},"","/${thread}");document.querySelector('#ads').insertAdjacentHTML('beforeend','<article id="reply" data-testid="tweet"><span>広告</span></article>')`,
  )
  await visible(thread, '#reply', false)
  await guest(thread, 'document.querySelector("#reply span").firstChild.data="通常の返信"')
  await visible(thread, '#reply', true)
  await toggle(hideAds, false)
  await visible(thread, '#paid', true)
  await guest(thread, 'document.querySelector("#ads").remove();history.back()')
  await visible('home', 'article', true)
  console.log('Ad hiding is opt-in, reversible and ignores regular posts and recycled reply rows')
  console.log(
    'Standalone posts and final replies use full width. Earlier posts halve the indent and align the stems.',
  )
  await click('閉じる')
  await until(
    () =>
      guest('home', 'getComputedStyle(document.querySelector("[data-testid=tweetText] span")).fontSize==="19px"'),
    'X text size did not change',
  )
  await click('設定')
  await click('表示')
  await toggle('画像と動画の拡大', true)
  await toggle('その人の直前の投稿を調べるボタンを表示', true)
  await click('タイルの標準設定')
  await (await panelWindow(app, 'settings')).locator('#refresh-seconds').fill('73')
  await click('閉じる')
  await click('タイル設定')
  assert.equal(await (await field()).inputValue(), '8')
  await panelSwitch(app, '自動更新する', false)
  assert.equal(await (await field()).count(), 0)
  await click('適用')
  const auto = page.locator('.col-head .auto-status').first()
  const enable = '自動更新を開始（73 秒ごと）'
  const rail = page.locator('.rail-column').first()
  await page.locator('.drawer-brand').hover()
  await rail.locator('.rail-target').waitFor()
  assert.equal(await rail.locator('.rail-number').count(), 0)
  const refreshAccess = () =>
    rail.locator('.enable-refresh').evaluate((el) => ({
      visible: el.checkVisibility({ opacityProperty: true }),
      pointer: getComputedStyle(el).pointerEvents,
    }))
  assert.deepEqual(await refreshAccess(), { visible: false, pointer: 'none' })
  await rail.hover()
  await rail.getByRole('button', { name: enable }).waitFor()
  assert.deepEqual(await refreshAccess(), { visible: true, pointer: 'auto' })
  assert.equal(await page.locator('.auto-status').count(), 0)
  assert.equal(await progress.count(), 0)
  await showTitleBar(page.locator('.column').first())
  await page.locator('.col-head').getByRole('button', { name: enable }).click()
  await click('タイル設定')
  assert.equal(await (await field()).inputValue(), '73')
  await (await field()).fill('5')
  await click('適用')
  assert.equal(await page.locator('.enable-refresh').count(), 0)
  await visible('home', '.deck-prior[aria-label] svg', true)
  await visible('home', '.deck-enlarge', true)
  await page.locator('.surface').evaluate((el) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/plain', 'https://x.com/notifications')
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await until(() => guest('notifications', 'localStorage.getItem("fixture")==="1"'), 'Missing sibling column')
  await until(() => guest('home', 'innerWidth < 900'), 'Waiting for two columns')
  assert.deepEqual(
    await page.locator('.column > .reload-progress').evaluateAll((els) => els.map((el) => el.max)),
    [5],
  )
  assert.equal(await page.locator('.col-head .lucide-timer, .rail-column .lucide-timer').count(), 0)
  await testMedia(app, guest, until)
  await showTitleBar(page.locator('.column').last())
  assert.equal(await page.locator('.column').last().locator('.enable-refresh').count(), 0)
  await page.locator('.col-head .head-actions button:last-child').last().click()
  assert.equal(await (await field()).count(), 0)
  await click('タイルを削除')
  await click('削除')
  await click('設定')
  await click('表示')
  await toggle('画像と動画の拡大', false)
  await toggle('その人の直前の投稿を調べるボタンを表示', false)
  await click('閉じる')
  await visible('home', '.deck-prior', false)
  await visible('home', '.deck-enlarge', false)
  await until(() => guest('home', 'document.body.dataset.newPosts==="yes"'), 'Home refresh did not run')
  await page.locator('.refresh-still').waitFor({ state: 'detached' })
  await guest(
    'home',
    `(() => {
    const notice = document.createElement('button')
    notice.id = 'new-posts'
    notice.style.cssText = 'display:block;height:54px;width:100%;margin:0'
    notice.textContent = '１２ 件のポストを表示'
    notice.onclick = () => {
      document.body.dataset.noticeClicked='yes'
      notice.remove()
    }
    document.querySelector('main').prepend(notice)
    window.dispatchEvent(new WheelEvent('wheel',{deltaY:600}))
    window.scrollTo(0,600)
  })()`,
  )
  await page.waitForSelector('.col-head .auto-status[data-state=scroll] svg')
  assert.equal(await auto.getAttribute('title'), '自動更新を一時停止中 · 先頭に戻ると再開')
  assert.equal(await rail.locator('.auto-status .lucide-pause').count(), 1)
  assert.equal(await guest('home', '!!document.querySelector("#new-posts")'), true)
  await guest('home', 'document.getElementById("new-posts").style.display="none"; window.scrollTo(0,0)')
  await page.waitForSelector('.column > .reload-progress[data-paused=false]')
  assert.equal(await page.locator('.auto-status').count(), 0)
  await guest(
    'home',
    `document.documentElement.dispatchEvent(new MouseEvent("mouseenter"))
    delete document.body.dataset.newPosts
    document.getElementById("new-posts").style.display="block"
    window.scrollTo(0,54)`,
  )
  assert.equal(await guest('home', 'scrollY'), 54, 'Hover fixture did not reach its initial offset')
  await page.waitForSelector('.col-head .auto-status[data-state=hover] svg')
  assert.equal(await auto.getAttribute('title'), '自動更新を一時停止中 · マウスを外すと自動更新を再開')
  assert.equal(await progress.evaluate((el) => el.max), 5)
  assert.equal(await progress.evaluate((el) => el.getBoundingClientRect().height), 3)
  assert.equal(await fetchTimeline(), 'ok')
  await until(async () => await progress.evaluate((el) => el.value === 0), 'No pending update while hovered')
  assert.equal(await progress.getAttribute('aria-valuetext'), '更新待ち')
  await visibleProgress()
  assert.equal(await guest('home', 'document.body.dataset.newPosts || ""'), '')
  assert.equal(await guest('home', 'scrollY'), 54)
  assert.equal(await guest('home', 'document.body.dataset.noticeClicked || ""'), '')
  assert.deepEqual(await menu(true), selectedItems)
  await guest('home', 'document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))')
  await wait(1400)
  assert.equal(await guest('home', 'document.body.dataset.noticeClicked || ""'), '')
  await app.evaluate(() => globalThis.testMenu.emit('menu-will-close'))
  await page.waitForSelector('.app.quiet')
  assert.equal(await guest('home', 'getSelection().toString()'), '東京 & 海')
  await until(
    () => guest('home', 'document.body.dataset.noticeClicked==="yes" && scrollY===0'),
    'A remaining text selection paused home refresh after menu dismissal',
    3500,
  )
  await page.waitForSelector('.column > .reload-progress[data-paused=false]')
  console.log('Home waits for hover and menu dismissal, then follows new posts even with highlighted text')
  await click('タイル設定')
  await (await field()).fill('60')
  await click('適用')
  await page.mouse.move(500, 400)
  await until(
    async () => await progress.evaluate((el) => el.max === 60 && el.value > 50 && el.value < 60),
    'No reload countdown',
  )
  await showTitleBar(page.locator('.column').first())
  await page.locator('.col-head').first().hover()
  await until(
    async () => (await progress.getAttribute('data-paused')) === 'true',
    'Header hover did not pause reload',
  )
  const pausedAt = await progress.evaluate((el) => el.value)
  await until(
    async () => (await progress.evaluate((el) => el.value)) < pausedAt,
    'Paused header hover did not advance the countdown',
  )
  const beforeResume = await progress.evaluate((el) => el.value)
  assert.equal(await progress.getAttribute('data-paused'), 'true')
  await page.mouse.move(500, 400)
  await until(
    async () =>
      (await progress.evaluate((el) => el.value)) < beforeResume &&
      (await progress.getAttribute('data-paused')) === 'false',
    'Countdown did not resume',
  )
  console.log('Text size, pending home updates and low-contrast countdown pause/resume passed')
  const visibleId = () =>
    app.evaluate(
      ({ BrowserWindow }) =>
        globalThis.testDeck.contentView.children.find((host) => host.getVisible())?.children[0].webContents.id,
    )
  const beforeReload = await visibleId()
  assert.ok(beforeReload)
  await app.evaluate(() => {
    globalThis.testReload = 'slow'
  })
  await click('再読み込み')
  await until(() => app.evaluate(() => !!globalThis.completeRequest), 'No staged navigation')
  assert.equal(await visibleId(), beforeReload)
  await page.mouse.move(160, 300)
  await app.evaluate(
    ({ webContents }, id) =>
      webContents
        .fromId(id)
        .executeJavaScript('document.documentElement.dispatchEvent(new MouseEvent("mouseenter"))'),
    beforeReload,
  )
  await app.evaluate(() => {
    globalThis.completeRequest()
  })
  const stagedId = () =>
    app.evaluate(
      ({ webContents }, id) =>
        webContents
          .getAllWebContents()
          .find((w) => w.id !== id && w.getURL() === 'https://x.com/home' && !w.isLoading())?.id,
      beforeReload,
    )
  await until(stagedId, 'Incoming page did not load')
  const incoming = await stagedId()
  await wait(550)
  assert.equal(await visibleId(), beforeReload)
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id)
    wc.on('ipc-message', (_event, channel, type) => {
      if (channel === 'guest' && type === 'rendered') globalThis.readyView = id
    })
    return wc.executeJavaScript('document.querySelector("[data-testid=primaryColumn]").append(window.pendingPost)')
  }, incoming)
  await until(
    () => app.evaluate((_, id) => globalThis.readyView === id, incoming),
    'Incoming posts did not render',
  )
  assert.equal(await visibleId(), beforeReload)
  await app.evaluate(
    ({ webContents }, id) =>
      webContents
        .fromId(id)
        .executeJavaScript('document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))'),
    beforeReload,
  )
  await until(async () => (await visibleId()) === incoming, 'Ready page not swapped after hover')
  // Removing the view and closing the Chromium page are separate events.
  await until(
    () => app.evaluate(({ webContents }, id) => !webContents.fromId(id), beforeReload),
    'The previous timeline was not destroyed after swapping views',
  )
  assert.ok(
    await app.evaluate(({ webContents }, id) => webContents.fromId(id).navigationHistory.canGoBack(), incoming),
  )
  await app.evaluate(() => {
    globalThis.testReload = 'fail'
  })
  await click('再読み込み')
  const failure = page.locator('.column .reload-failure')
  await failure.getByText(/の更新に失敗/).waitFor()
  await failure.getByText(/エラー番号 503/).waitFor()
  await failure.getByText(/最終読み込み .*\d+:\d+/).waitFor()
  assert.ok(await failure.getByRole('button', { name: '再試行' }).isVisible())
  assert.equal(await visibleId(), incoming)
  await page.mouse.move(160, 300)
  assert.equal(await guest('home', '!!document.querySelector("article")'), true)
  await failure.getByRole('button', { name: '更新エラーを閉じる' }).click()
  await failure.waitFor({ state: 'detached' })
  assert.equal(await visibleId(), incoming)
  console.log('Previous view kept through slow download, delayed rendering, pointer hover and failed reload')
  await page.keyboard.press('Control+ArrowDown')
  await until(() => guest('home', '!!document.querySelector("[data-deck-active]")'), 'No selection')
  await page.keyboard.press('Control+f')
  await page.waitForSelector('.searchbox input:focus')
  assert.notEqual(await guest('home', 'document.querySelector("[data-testid=like]").textContent'), 'Liked')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+l')
  await until(
    () => guest('home', 'document.querySelector("[data-testid=like]").textContent==="Liked"'),
    'Like not triggered',
  )
  const setShortcuts = (shortcuts) =>
    page.evaluate(async (shortcuts) => {
      const { state } = await window.deck.boot()
      return window.deck.change(state.active, { type: 'preferences', patch: { shortcuts } })
    }, shortcuts)
  const pressInTile = (keyCode) =>
    app.evaluate(
      ({ webContents }, { id, keyCode }) => {
        const wc = webContents.fromId(id)
        wc.focus()
        for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode, modifiers: ['control'] })
      },
      { id: incoming, keyCode },
    )
  await setShortcuts({ like: ['Ctrl+J'] })
  await guest('home', 'void (document.querySelector("[data-testid=like]").textContent="")')
  await pressInTile('L')
  await pressInTile('J')
  await until(
    () => guest('home', 'document.querySelector("[data-testid=like]").textContent==="Liked"'),
    'A tile did not follow the changed shortcut',
  )
  await setShortcuts({})
  await click('アカウント')
  const accountMenu = page.getByRole('menu')
  const chooseAccount = (handle) => accountMenu.getByRole('menuitemradio').filter({ hasText: handle }).click()
  await accountMenu.waitFor()
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1)
  await accountMenu.getByRole('menuitem', { name: '@demo_1 の設定' }).click()
  const editor = await panelWindow(app, 'settings')
  assert.equal(await editor.getByRole('textbox', { name: '表示名' }).inputValue(), '@demo_1')
  await panelClick(app, 'タイルの標準設定', 'settings')
  await editor.getByRole('checkbox', { name: 'AI', exact: true }).check()
  await closePanel(app, '閉じる', 'settings')
  await until(() => editor.isClosed(), 'Editor still open')
  await page.locator('.deck-select').click()
  await page.getByRole('button', { name: '常に手前に表示' }).click()
  await page.locator('.deck-select').click()
  await click('アカウント')
  await accountMenu.getByRole('menuitem', { name: 'アカウントの管理' }).click()
  const settings = await panelWindow(app, 'settings')
  await settings.getByRole('heading', { name: '標準のアカウント' }).waitFor()
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2)
  await panelClick(app, 'X アカウントを追加', 'settings')
  const setup = await panelWindow(app, 'login')
  await setup.getByRole('heading', { name: 'アカウントの設定' }).waitFor()
  const accountWindow = await app.browserWindow(setup)
  const settingsWindow = await app.browserWindow(settings)
  const owner = () => accountWindow.evaluate((win) => win.getParentWindow()?.id)
  assert.equal(await owner(), await settingsWindow.evaluate((win) => win.id))
  assert.ok(await accountWindow.evaluate((win) => win.isAlwaysOnTop() && !win.isModal()))
  assert.equal(await setup.locator('.topics input').count(), 9)
  assert.equal(await setup.locator('input[type=number]').count(), 0)
  assert.equal(await setup.getByRole('switch', { name: '投稿者の国・地域を表示' }).isChecked(), false)
  const initialTopic = setup.getByRole('checkbox', { name: 'AI', exact: true })
  assert.ok(await initialTopic.isChecked())
  await initialTopic.uncheck()
  // Neither completion action should overwrite a change in Settings.
  await panelClick(app, 'タイルの標準設定', 'settings')
  await settings.locator('#refresh-seconds').fill('81')
  await closePanel(app, '閉じる', 'settings')
  await until(async () => (await owner()) === undefined, 'Setup did not survive closing settings')
  assert.equal(await initialTopic.isChecked(), false)
  await panelClick(app, '設定を完了してタイルを追加', 'login')
  await until(() => setup.isClosed(), 'Account setup did not close')
  const picker = await panelWindow(app, 'add')
  const addedAccount = await savedState()
  assert.deepEqual(addedAccount.prefs.defaultSnoozedTopics, ['ai'])
  assert.deepEqual(addedAccount.profiles.at(-1).overrides.active.snoozedTopics, [])
  assert.equal(addedAccount.prefs.defaults.refreshSeconds, 81)
  assert.equal(addedAccount.decks[0].columns.length, 1)
  assert.equal(addedAccount.decks[0].columns[0].refreshSeconds, 60)
  assert.ok((await accountButton(picker).innerText()).includes(addedAccount.profiles[1].name))
  await closePanel(app, 'ホーム', 'add')
  await until(() => guest('home', '!!document.body', 1), 'No second home timeline')
  assert.equal(await page.locator('.column').count(), 2)
  const newHome = (await savedState()).decks[0].columns[1]
  assert.equal(newHome.profile, addedAccount.profiles[1].id)
  assert.equal(newHome.refreshSeconds, 81)
  const checkColumnBadges = async () => {
    for (const selector of ['.rail-target', '.col-head']) {
      const badges = await page.locator(selector + ' .column-kind').evaluateAll((icons) =>
        icons.map((icon) => {
          const kind = icon.querySelector('svg').getBoundingClientRect()
          const badge = icon.querySelector('.badge')
          const box = badge.getBoundingClientRect()
          return {
            name: badge.title,
            small: box.width === box.height && box.width > 0 && box.width < kind.width,
            corner:
              box.x > kind.x &&
              box.x < kind.right &&
              box.right > kind.right &&
              box.y > kind.y &&
              box.y < kind.bottom &&
              box.bottom > kind.bottom,
          }
        }),
      )
      assert.ok(badges.length >= 2)
      assert.deepEqual(
        badges.slice(0, 2),
        addedAccount.profiles.map(({ name }) => ({ name, small: true, corner: true })),
      )
    }
  }
  await page.locator('.rail-target').first().hover()
  await checkColumnBadges()
  await click('アカウント')
  await accountMenu.getByRole('menuitem', { name: '@demo_2 の設定' }).click()
  const secondEditor = await panelWindow(app, 'settings')
  assert.equal(await secondEditor.getByRole('textbox', { name: '表示名' }).inputValue(), '@demo_2')
  assert.equal((await savedState()).decks[0].primary, addedAccount.profiles[0].id)
  const browser = secondEditor.getByRole('combobox', { name: '外部ブラウザの種類' })
  assert.equal(await browser.inputValue(), 'inherit')
  await browser.selectOption({ value: '' })
  const saved = secondEditor.locator('.saved-searches')
  await until(async () => (await savedState()).profiles[1].edge === '', 'The account browser was not saved')
  await secondEditor.getByRole('tab', { name: '保存済み検索' }).click()
  await saved.locator('input').fill('東京')
  await saved.getByRole('button', { name: '追加' }).click()
  await saved.getByRole('button', { name: '編集' }).click()
  assert.equal(await saved.locator('input').inputValue(), '東京')
  await saved.locator('input').fill('東京タワー')
  await saved.locator('select').selectOption('top')
  await saved.getByRole('button', { name: '更新' }).click()
  await saved.getByText('東京タワー').waitFor()
  await secondEditor.getByRole('button', { name: 'アカウントの一覧に戻る' }).click()
  await secondEditor.getByRole('heading', { name: '標準のアカウント' }).waitFor()
  await closePanel(app, '閉じる', 'settings')
  await page.keyboard.press('Control+k')
  await page.locator('.searchbox input').fill('')
  await page.getByRole('button', { name: '検索ウィンドウと保存済み検索' }).click()
  const advanced = await panelWindow(app, 'search')
  const searchAccount = accountButton(advanced)
  const suggestion = advanced.locator('.suggestions .link').filter({ hasText: '東京タワー' })
  assert.equal(await suggestion.count(), 0)
  await searchAccount.click()
  const choices = advanced.getByRole('menuitemradio')
  assert.equal(await choices.count(), 2)
  assert.ok(await choices.first().isChecked())
  await choices.filter({ hasText: 'demo_2' }).click()
  await suggestion.click()
  await until(
    () =>
      guest(
        'search',
        'document.querySelector("header a").pathname==="/demo_2" && !new URL(location.href).searchParams.has("f")',
      ),
    'Saved search opened with the wrong account or order',
  )
  await searchAccount.click()
  assert.ok(await choices.last().isChecked())
  const searchWindow = await app.browserWindow(advanced)
  await until(async () => {
    const top = (await choices.first().boundingBox()).y
    return searchWindow.evaluate(
      (win, y) =>
        win.contentView.children.every((host) => {
          const bounds = host.getBounds()
          return !host.getVisible() || bounds.y + bounds.height <= Math.round(y)
        }),
      top,
    )
  }, 'The X view covers the search account options')
  await choices.filter({ hasText: 'demo_1' }).click()
  await until(
    () => guest('search', 'document.querySelector("header a").pathname==="/demo_1"'),
    'Search results did not change session',
  )
  await advanced.getByRole('button', { name: '検索を保存' }).click()
  await advanced.getByRole('button', { name: '保存済み' }).waitFor()
  await advanced.locator('.search-form input').fill('')
  await advanced
    .locator('.suggestions .line')
    .filter({ hasText: '東京タワー' })
    .getByRole('button', { name: '削除' })
    .click()
  await suggestion.waitFor({ state: 'detached' })
  assert.equal((await savedState()).profiles[1].searches.length, 1)
  await closePanel(app, '閉じる', 'search')
  console.log('Per-account browser preference, saved search edits and live search session switches passed')
  console.log(
    'Account setup stays above settings and saves independently. Only an explicit choice creates a column.',
  )
  const [one, two] = addedAccount.profiles
  // Capture both attached homes together. Global WebContents order can change between reads.
  const storage = await app.evaluate(
    async ({ session }, ids) => {
      const homes = globalThis.testDeck.contentView.children
        .map((host) => host.children[0]?.webContents)
        .filter((wc) => wc?.getURL() === 'https://x.com/home')
      const [first, second] = ids.map((id) => {
        const partition = session.fromPartition('persist:deck-' + id)
        return homes.find((wc) => wc.session === partition)
      })
      if (homes.length !== 2 || !first || !second || first.session === second.session)
        throw Error('Expected two home tiles in distinct account partitions')
      const read = '[document.querySelector("header a").pathname, localStorage.getItem("fixture")]'
      const initial = await Promise.all([first, second].map((wc) => wc.executeJavaScript(read)))
      await second.executeJavaScript('localStorage.setItem("fixture","2")')
      return { initial, first: await first.executeJavaScript(read), second: await second.executeJavaScript(read) }
    },
    [one.id, two.id],
  )
  assert.deepEqual(storage, {
    initial: [
      ['/demo_1', '1'],
      ['/demo_2', null],
    ],
    first: ['/demo_1', '1'],
    second: ['/demo_2', '2'],
  })
  console.log('Distinct account partitions and independent localStorage writes passed')
  console.log('Isolated profiles, auto refresh, post shortcuts, installed extension and injected controls passed')
  await page.keyboard.press('Control+n')
  await until(() => guest('compose', '!!document.body'), 'Composer missing')
  const composer = await panelWindow(app, 'compose')
  const composeAvatar = composer.locator('.profile-select img.badge')
  assert.equal(await composeAvatar.getAttribute('src'), avatarSrc)
  await click('アカウント')
  await chooseAccount('demo_2')
  await until(async () => (await savedState()).decks[0].primary === two.id, 'Deck account not saved')
  const switched = await savedState()
  assert.equal(switched.primary, one.id)
  assert.deepEqual(
    switched.decks[0].columns.map((c) => c.profile),
    [one.id, two.id],
  )
  assert.ok((await accountButton(composer).innerText()).includes(one.name))
  await accountButton(composer).click()
  await composer.keyboard.press('Escape')
  assert.equal(await accountButton(composer).getAttribute('aria-expanded'), 'false')
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 2)
  await composer.keyboard.press('Control+p')
  await until(
    () => guest('compose', 'document.querySelector("header a").pathname==="/demo_2"'),
    'Account switch failed',
  )
  await composer.locator('.profile-select span.badge').waitFor()
  await avatarFixture('avatar', 'compose', 'demo_2')
  await composeAvatar.waitFor()
  assert.equal(await composeAvatar.getAttribute('src'), avatarSrc)
  assert.equal(await composer.getByRole('button', { name: 'ポストする' }).count(), 0)
  assert.equal(await guest('compose', 'document.querySelectorAll("[data-testid=tweetButton]").length'), 1)
  // A synchronous success on keydown can destroy the target before Playwright
  // releases Enter and Control. Complete the simulated post only after keyup.
  await composer.keyboard.press('Control+Enter')
  await until(() => guest('compose', '!!window.finishPost'), 'Shortcut did not activate the post button')
  assert.equal(composer.isClosed(), false, 'The composer closed before the post succeeded')
  await guest('compose', 'window.finishPost()')
  await until(() => composer.isClosed(), 'Composer did not close')
  await page.keyboard.press('Control+k')
  const quick = page.locator('.searchbox input')
  await quick.fill('test #deck')
  await quick.press('Enter')
  await until(() => guest('search', '!!document.body'), 'Search missing')
  assert.equal(await guest('search', 'document.querySelector("header a").pathname'), '/demo_2')
  assert.equal(await page.locator('dialog').count(), 0)
  assert.equal(await page.locator('.column').count(), 2)
  assert.equal(await guest('search', 'new URL(location.href).searchParams.get("f")'), 'live')
  assert.equal(await guest('search', 'new URL(location.href).searchParams.get("q")'), 'test #deck')
  const right = await page.locator('.quick-results').evaluate((el) => Math.round(el.getBoundingClientRect().left))
  await until(
    () =>
      app.evaluate(({ BrowserWindow }, right) => {
        const views = globalThis.testDeck.contentView.children.filter((h) => h.getVisible())
        return (
          views.length >= 2 &&
          views.every((h) => {
            const box = h.getBounds()
            return box.x >= right || box.x + box.width <= right
          })
        )
      }, right),
    'Native timeline overlapped the search pane',
  )
  await click('タイルに追加')
  await until(
    async () => (await page.locator('.col-title').last().textContent()) === 'test #deck',
    'The added search did not appear in the deck',
  )
  console.log('Composer, account switch, auto-close and pinning search passed')
  await page.locator('.surface').evaluate((el) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/plain', 'https://x.com/i/lists/442211')
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  const list = 'i/lists/442211'
  await until(() => guest(list, '!!document.querySelector("h2")'), 'Missing list view')
  await guest(list, 'document.querySelector("h2").textContent="東京の交通情報"')
  const title = () => page.locator('.col-title').last().textContent()
  await until(async () => (await title()) === '東京の交通情報', 'List heading missing')
  await guest(list, 'history.pushState({}, "", "/demo_1/status/123")')
  await wait(500)
  assert.equal(await title(), '東京の交通情報')
  await guest('demo_1/status/123', 'history.back()')
  await until(() => guest(list, '!!document.querySelector("h2")'), 'List page did not return')
  await showTitleBar(page.locator('.column').last())
  await page.locator('.col-head .head-actions button:last-child').last().click()
  await toggle('X のページヘッダー', false)
  await click('適用')
  await visible(list, 'header h2', false)
  await guest(list, 'document.querySelector("h2").remove(); document.title="(2) 鉄道ニュース / X"')
  await until(async () => (await title()) === '鉄道ニュース', 'List title fallback missing')
  await guest(
    list,
    `document.title="(10+) Lists / X"; document.querySelector("[data-testid=primaryColumn]").insertAdjacentHTML("afterbegin",'<section role="region" aria-label="タイムライン ： 運行情報"></section>')`,
  )
  await until(async () => (await title()) === '運行情報', 'Localized timeline label missing')
  await guest(
    list,
    `document.querySelector('[data-testid=TopNavBar]').innerHTML='<h1>鉄道<img alt="🚃">情報</h1>'`,
  )
  await until(async () => (await title()) === '鉄道🚃情報', 'Hidden list heading or emoji missing')
  await showTitleBar(page.locator('.column').last())
  await page.locator('.col-head .head-actions button:last-child').last().click()
  await (await panelWindow(app, 'edit')).getByRole('textbox', { name: 'タイル名', exact: true }).fill('手動名')
  await click('適用')
  await guest(list, 'document.title="新しい名前 / X"')
  await wait(500)
  assert.equal(await title(), '手動名')
  console.log('List title discovery, title fallback and custom name priority passed')
  // First end the previous header hover. Otherwise its delayed leave can
  // race the new input, or a pre-existing pause can make this test pass.
  await page.mouse.move(400, 300)
  const lastColumn = page.locator('.column').last()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.col-head')).opacity === '0')
  await lastColumn.locator('.reload-progress[data-paused=false]').waitFor()
  // Enter a non-home timeline in the very IPC callback that declares the new page ready.
  // This makes the native mouse event race the swap without relying on network timing.
  const oldList = await app.evaluate(({ webContents, ipcMain, BrowserWindow }, part) => {
    const old = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/' + part)
    const host = globalThis.testDeck.contentView.children.find((v) => v.children[0]?.webContents === old)
    if (!host?.getVisible()) throw Error('List outside the viewport before reload')
    const onRender = (e, kind) => {
      if (kind !== 'rendered' || e.sender.id === old.id || e.sender.getURL() !== old.getURL()) return
      ipcMain.removeListener('guest', onRender)
      globalThis.nextList = e.sender.id
      old.once('before-mouse-event', (_, { type, y }) => {
        globalThis.listEntry = [type, y]
      })
      old.sendInputEvent({ type: 'mouseMove', x: 120, y: 125 })
    }
    ipcMain.on('guest', onRender)
    return old.id
  }, list)
  await lastColumn.evaluate((el) => window.deck.command(el.id.slice(4), 'reload'))
  await until(() => app.evaluate(() => !!globalThis.nextList), 'List reload did not render')
  await until(() => app.evaluate(() => !!globalThis.listEntry), 'List missed native input')
  assert.deepEqual(await app.evaluate(() => globalThis.listEntry), ['mouseMove', 125])
  await wait(550)
  assert.ok(
    await app.evaluate(({ webContents }, id) => !!webContents.fromId(id), oldList),
    'List replaced under pointer',
  )
  await app.evaluate(({ webContents }, id) => {
    const wc = webContents.fromId(id)
    wc.sendInputEvent({ type: 'mouseLeave', x: 0, y: 0 })
    return wc.executeJavaScript('document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))')
  }, oldList)
  await until(
    () =>
      app.evaluate(
        ({ webContents }, id) => !webContents.fromId(id) && !!webContents.fromId(globalThis.nextList),
        oldList,
      ),
    'List not replaced on leave',
  )
  console.log('List reload waited for a pointer entering at render completion')
  await page.keyboard.press('F9')
  await page.waitForSelector('.drawer-edge')
  // The last dialog's Apply button can land on the bottom edge after resizing.
  await page.mouse.move(300, 200)
  await app.evaluate(({ BrowserWindow }) => globalThis.testDeck.setContentSize(810, 660))
  await page.waitForFunction(() => {
    const surface = document.querySelector('.surface')
    return innerWidth <= 811 && surface.scrollWidth > surface.clientWidth + 65
  })
  await page.locator('.surface').evaluate((el) => {
    el.scrollLeft = 65
  })
  const firstNativeView = () =>
    app.evaluate(({ BrowserWindow }) => {
      const hosts = globalThis.testDeck.contentView.children.filter((host) => host.getVisible())
      const first = hosts.sort((a, b) => a.getBounds().x - b.getBounds().x)[0]
      const child = first?.children[0].getBounds()
      return first && { left: first.getBounds().x, width: child.width, offset: child.x }
    })
  const edge = await page.locator('.drawer-edge').evaluate((el) => Math.ceil(el.getBoundingClientRect().right))
  await until(async () => {
    const view = await firstNativeView()
    return view?.left === edge && view.offset === -65
  }, 'Native view did not reach the scrolled position at the hover edge')
  const before = await firstNativeView()
  const track = page.locator('.deck-scroll-x')
  const nativeTitles = () =>
    app.evaluate(({ BrowserWindow }) => {
      const hosts = globalThis.testDeck.contentView.children.filter((host) => host.getVisible())
      return hosts.filter((host) => host.children[0].getBounds().y === -44).length
    })
  await moveInView(200)
  await track.waitFor({ state: 'hidden' })
  await until(async () => (await nativeTitles()) === 0, 'F9 pinned the last clicked column control')
  // Repeat after a background reload, with no sidebar toggle to repair the layout.
  for (const target of [100, -85]) {
    await moveInView(100, 20)
    await until(async () => (await nativeTitles()) >= 2, 'Neighboring timelines covered the shared title row')
    await moveInView(110)
    await until(async () => (await nativeTitles()) === 0, 'Title row stayed open')
    await moveInView((await viewport()).height - 5)
    await track.waitFor()
    const box = await track.locator('div').boundingBox()
    const scroll = () => page.locator('.surface').evaluate((el) => el.scrollLeft)
    const start = await scroll()
    await page.mouse.move(box.x + 140, box.y + 2)
    await page.mouse.down()
    await page.mouse.move(box.x + 140 + target / 3, box.y + 2, { steps: 3 })
    const mid = await scroll()
    assert.ok((mid - start) * target > 0)
    // A late move from the native view must not drop the grip mid-drag.
    await moveInView(200)
    await wait(1200)
    assert.ok(await track.isVisible())
    await page.mouse.move(box.x + 140 + target, box.y + 2, { steps: 5 })
    await page.mouse.up()
    assert.ok(((await scroll()) - mid) * target > 0, 'Drag stopped when X moved under the pointer')
    // Enter X directly: the shell can still believe the thumb is hovered.
    await wait(1200)
    assert.equal(await track.isVisible(), true)
    await moveInView(200)
    await track.waitFor({ state: 'hidden' })
    await page.mouse.move(300, 200)
    await page.locator('.surface').evaluate((el) => (el.scrollLeft = 65))
    await track.waitFor({ state: 'hidden' })
  }
  console.log('Native hover and horizontal scrolling still respond after refresh and repeated drags')
  await page.locator('.drawer-edge').hover()
  const drawerRight = await page
    .locator('#navigation')
    .evaluate((el) => Math.ceil(el.getBoundingClientRect().right))
  await checkBadge()
  await until(async () => (await firstNativeView())?.left === drawerRight, 'Guest covered the preview')
  assert.equal((await firstNativeView()).width, before.width)
  await page.mouse.move(600, 50)
  await until(async () => (await firstNativeView())?.left === edge, 'Guest not restored on pointer leave')
  await page.locator('.drawer-edge').hover()
  await page.getByRole('button', { name: 'アイコン表示に切り替え' }).click()
  await page.mouse.move(600, 200)
  const narrow = page.locator('#navigation.narrow')
  await narrow.waitFor()
  await checkBadge()
  const railRight = await narrow.evaluate((el) => Math.ceil(el.getBoundingClientRect().right))
  await until(async () => (await firstNativeView())?.left === railRight, 'Guest covered the icons')
  const atRest = await firstNativeView()
  const iconPositions = () =>
    page.locator('#navigation').evaluate((nav) =>
      Array.from(
        nav.querySelectorAll('.drawer-brand img,button:not(.icon) > :is(.badge,svg,.column-kind):first-child'),
        (icon) => {
          const box = icon.getBoundingClientRect()
          return [box.x, box.y, icon.closest('button')?.getBoundingClientRect().left]
        },
      ),
    )
  const atRestIcons = await iconPositions()
  await checkColumnBadges()
  assert.ok(atRestIcons.length >= 6)
  await page.locator('.drawer-account').hover()
  await page.getByRole('button', { name: 'ワイド表示に切り替え' }).waitFor()
  assert.deepEqual(await iconPositions(), atRestIcons)
  const expandedRight = await page
    .locator('#navigation')
    .evaluate((el) => Math.ceil(el.getBoundingClientRect().right))
  assert.ok(expandedRight > railRight + 100)
  await until(async () => (await firstNativeView())?.left === expandedRight, 'Guest covered sidebar labels')
  assert.equal((await firstNativeView()).width, atRest.width)
  await page.mouse.move(600, 200)
  await narrow.waitFor()
  assert.deepEqual(await iconPositions(), atRestIcons)
  await until(async () => (await firstNativeView())?.left === railRight, 'Guest not restored beside icons')
  assert.deepEqual(await firstNativeView(), atRest)
  console.log('Hover edge and overlay stay above horizontally scrolled native views without resizing X')
  await page.locator('.drawer-account').hover()
  await click('設定')
  await panelClick(app, 'デッキの管理', 'settings')
  const manager = await panelWindow(app, 'settings')
  assert.equal(await manager.locator('.switch-deck .badge').getAttribute('title'), two.name)
  await accountButton(manager).click()
  await manager.getByRole('menuitem', { name: 'アカウントの管理' }).click()
  await manager.getByRole('heading', { name: '標準のアカウント' }).waitFor()
  await panelClick(app, 'デッキの管理', 'settings')
  await manager.getByPlaceholder('デッキ名').fill('Work')
  await closePanel(app, '作成', 'settings')
  await until(async () => (await savedState()).decks.length === 2, 'Deck creation failed')
  assert.deepEqual(
    (await savedState()).decks.map((d) => d.primary),
    [two.id, one.id],
  )
  await click('設定')
  await panelClick(app, 'アカウント', 'settings')
  const defaultsPanel = await panelWindow(app, 'settings')
  await defaultsPanel.getByRole('button', { name: /demo_2/, pressed: false }).click()
  await closePanel(app, '閉じる', 'settings')
  await until(async () => (await savedState()).primary === two.id, 'Default account not saved')
  assert.deepEqual(
    (await savedState()).decks.map((d) => d.primary),
    [two.id, one.id],
  )
  await page.reload()
  await page.waitForSelector('#navigation:not(.narrow)')
  assert.equal(await page.locator('.drawer-account').getAttribute('title'), one.name)
  await page.locator('.drawer-account').hover()
  await page.locator('.deck-select').click()
  await page.getByRole('button', { name: 'メインデッキ', exact: true }).click()
  await page.mouse.move(350, 200)
  await page.waitForSelector('#navigation.narrow')
  await until(
    async () => (await page.locator('.drawer-account').getAttribute('title')) === two.name,
    'Wrong primary account after switching decks',
  )
  console.log('Sidebar switches only this deck. Settings affect new decks and choices survive a reload.')
  await page.locator('.drawer-account').hover()
  await click('設定')
  const accounts = await panelWindow(app, 'settings')
  await panelClick(app, 'アカウント', 'settings')
  await panelClick(app, 'X アカウントを追加', 'settings')
  const onboarding = await panelWindow(app, 'login')
  await onboarding.getByRole('heading', { name: 'アカウントの設定' }).waitFor()
  await closePanel(app, '設定を完了してデッキを作成', 'login')
  await accounts.getByRole('heading', { name: 'デッキの管理' }).waitFor()
  const beforeCreate = await savedState()
  assert.equal(beforeCreate.profiles.length, 3)
  assert.equal(beforeCreate.decks.length, 2)
  const added = beforeCreate.profiles.at(-1).id
  assert.ok((await accountButton(accounts).innerText()).includes(beforeCreate.profiles.at(-1).name))
  await accounts.getByPlaceholder('デッキ名').fill('新しいデッキ')
  await closePanel(app, '作成', 'settings')
  const created = await savedState()
  assert.equal(created.primary, two.id)
  assert.deepEqual(created.decks.slice(0, 2), beforeCreate.decks)
  assert.equal(created.decks.at(-1).primary, added)
  assert.equal(created.active, created.decks.at(-1).id)
  assert.deepEqual(created.decks.at(-1).columns, [])
  console.log('Account setup opened deck creation with the new account and preserved the default')
} catch (e) {
  console.log(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
  console.log((await app.windows()[0].locator('body').innerText()).slice(-550))
  throw e
} finally {
  await app.close()
}
