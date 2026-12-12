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
        <main><input placeholder="Search"><article data-testid="tweet"><a href="/${handle}/status/123"><time datetime="2026-01-01T00:00:00Z">Jan 1</time></a>
        <button data-testid="like" onclick="this.textContent='Liked'">Like</button>
        <div data-testid="tweetPhoto"><img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E"></div></article>
        <button data-testid="tweetButton" onclick="history.pushState({},'', '/home')">Post</button></main>`,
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
  await until(
    () => guest('home', 'getComputedStyle(document.querySelector("header")).display==="none"'),
    'X sidebar still visible',
  )
  assert.equal(await guest('home', 'document.documentElement.dataset.extension'), 'ok')
  await guest('home', 'localStorage.setItem("fixture","1")')
  await click('設定')
  await click('試験機能')
  await page.locator('input[role=switch]').nth(4).check()
  await page.locator('input[role=switch]').last().check()
  await click('全般')
  await page.locator('input[type=number]').fill('5')
  await click('閉じる')
  await until(
    () => guest('home', '!!document.querySelector(".deck-prior")&&!!document.querySelector(".deck-enlarge")'),
    'Missing media or prior-search control',
  )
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
