// Real Electron views and isolated sessions, with all X traffic served by a local fixture.
import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import { setTimeout as wait } from 'node:timers/promises'
const dir = await mkdtemp(path.resolve('.test-views-'))
console.log('Profile:', dir)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({ args: ['.', '--test-deck', '--user-data-dir=' + dir], env, timeout: 24000 })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(7000)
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
  await app.evaluate(({ app }) => {
    let i = 0
    app.on('session-created', (ses) => {
      const handle = 'demo_' + ++i
      ses.protocol.handle('https', (req) => {
        const url = new URL(req.url)
        if (url.hostname !== 'x.com') return new Response('Denied', { status: 403 })
        return new Response(
          `<!doctype html><title>Timeline</title><meta charset="utf-8">
        <style>body{height:2000px}</style><header role="banner">
        <a data-testid="AppTabBar_Profile_Link" href="/${handle}">Profile</a>
        <a data-testid="AppTabBar_Home_Link" onclick="document.body.dataset.newPosts='yes'">Home</a></header>
        <main><div data-testid="primaryColumn">
        <header data-testid="TopNavBar">Page header</header>
        <div data-testid="tweetTextarea_0">What's happening?</div>
        <input placeholder="Search"><article data-testid="tweet"><header>Author</header><a href="/${handle}/status/123"><time datetime="2026-01-01T00:00:00Z">Jan 1</time></a>
        <button data-testid="like" onclick="this.textContent='Liked'">Like</button>
        <div data-testid="tweetPhoto"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E"></div></article>
        <button data-testid="tweetButton" onclick="history.pushState({},'', '/home')">Post</button></div></main>`,
          { headers: { 'content-type': 'text/html' } },
        )
      })
    })
  })
  const click = async (name) => page.getByRole('button', { name, exact: true }).first().click()
  async function guest(part, code, n = 0) {
    return app.evaluate(
      async ({ webContents }, [part, code, n]) => {
        const wc = webContents.getAllWebContents().filter((w) => w.getURL().startsWith('https://x.com/' + part))[n]
        if (!wc || wc.isLoading()) return null
        return wc.executeJavaScript(code)
      },
      [part, code, n],
    )
  }
  async function until(probe, label, limit = 10000) {
    for (let i = 0; i < limit / 150; i++) {
      if (await probe()) return
      await wait(150)
    }
    throw Error(label)
  }
  await click('X にログイン')
  await click('ホームを追加して開始')
  await until(() => guest('home', '!!document.querySelector("header")'), 'No home timeline')
  assert.equal(await page.locator('.column').count(), 1)
  assert.deepEqual(await guest('home', '[typeof window.deck,typeof require,typeof process]'), [
    'undefined',
    'undefined',
    'undefined',
  ])
  assert.equal(await guest('home', 'document.documentElement.dataset.extension'), 'ok')
  const toggle = (name, on) => page.getByRole('switch', { name }).setChecked(on)
  const visible = (path, selector, shown) =>
    until(
      () => guest(path, `document.querySelector("${selector}")?.checkVisibility() === ${shown}`),
      `${path} expected ${selector} visibility to be ${shown}`,
    )
  await visible('home', 'header[role=banner]', false)
  await visible('home', '[data-testid=tweetTextarea_0]', false)
  for (const on of [true, false]) {
    await click('カラム設定')
    await toggle('X のサイドバー', on)
    await toggle('ホームの投稿ボックス', on)
    await toggle('X のページヘッダー', !on)
    await click('適用')
    await visible('home', 'header[role=banner]', on)
    await visible('home', '[data-testid=tweetTextarea_0]', on)
    await visible('home', '[data-testid=TopNavBar]', !on)
  }
  await guest('home', 'history.pushState({}, "", "/notifications/mentions")')
  await visible('notifications/mentions', '[data-testid=TopNavBar]', true)
  await click('カラム設定')
  await toggle('X のページヘッダー', false)
  await click('適用')
  await visible('notifications/mentions', '[data-testid=TopNavBar]', false)
  await guest('notifications/mentions', 'history.pushState({}, "", "/i/lists/12345")')
  await visible('i/lists/12345', '[data-testid=TopNavBar]', false)
  await visible('i/lists/12345', 'article header', true)
  await click('カラム設定')
  await toggle('X のページヘッダー', true)
  await click('適用')
  await visible('i/lists/12345', '[data-testid=TopNavBar]', true)
  await visible('i/lists/12345', 'header[role=banner]', false)
  await guest('i/lists/12345', 'history.pushState({}, "", "/home")')
  await visible('home', '[data-testid=tweetTextarea_0]', false)
  console.log('Sidebar, composer and page header switches passed on home, mentions and lists')
  await guest('home', 'localStorage.setItem("fixture","1")')
  await click('設定')
  await click('試験機能')
  await toggle('画像と動画の拡大ボタン', true)
  await toggle('投稿時刻の横の検索ボタン', true)
  await click('全般')
  await page.locator('input[type=number]').fill('5')
  await click('閉じる')
  await visible('home', '.deck-prior', true)
  await visible('home', '.deck-enlarge', true)
  await click('設定')
  await click('試験機能')
  await toggle('画像と動画の拡大ボタン', false)
  await toggle('投稿時刻の横の検索ボタン', false)
  await click('閉じる')
  await visible('home', '.deck-prior', false)
  await visible('home', '.deck-enlarge', false)
  await until(() => guest('home', 'document.body.dataset.newPosts==="yes"'), 'Home refresh did not run')
  await guest('home', 'window.scrollTo(0,600)')
  await page.waitForSelector('.dot.scroll')
  await guest('home', 'window.scrollTo(0,0)')
  await page.waitForSelector('.dot.running')
  await page.keyboard.press('Control+ArrowDown')
  await until(() => guest('home', '!!document.querySelector("[data-deck-active]")'), 'No selection')
  await page.keyboard.press('Control+l')
  await until(
    () => guest('home', 'document.querySelector("[data-testid=like]").textContent==="Liked"'),
    'Like not triggered',
  )
  await click('アカウント')
  await click('X アカウントを追加')
  await click('ホームを追加して開始')
  await until(() => guest('home', '!!document.body', 1), 'No second home timeline')
  assert.equal(await page.locator('.column').count(), 2)
  assert.deepEqual(
    [
      await guest('home', 'localStorage.getItem("fixture")'),
      await guest('home', 'localStorage.getItem("fixture")', 1),
    ].sort(),
    ['1', null],
  )
  console.log('Isolated profiles, auto refresh, post shortcuts, installed extension and injected controls passed')
  await page.keyboard.press('Control+n')
  await until(() => guest('compose', '!!document.body'), 'Composer missing')
  await page.keyboard.press('Control+p')
  await until(
    () => guest('compose', 'document.querySelector("header a").pathname==="/demo_2"'),
    'Account switch failed',
  )
  await click('ポストする')
  await page.waitForSelector('dialog', { state: 'detached' })
  await page.keyboard.press('Control+k')
  await page.locator('.search-form input').fill('test #deck')
  await click('検索')
  await until(() => guest('search', '!!document.body'), 'Search missing')
  await click('カラムに追加')
  assert.equal(await page.locator('.col-title').last().textContent(), 'test #deck')
  console.log('Composer, account switch, auto-close and pinning search passed')
} catch (e) {
  console.log(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
  console.log((await app.windows()[0].locator('body').innerText()).slice(-550))
  throw e
} finally {
  await app.close()
}
