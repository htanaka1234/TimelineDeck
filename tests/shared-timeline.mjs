import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, queryUrl, register } from '@timelinedeck/core/model'
import { executablePath } from './executable.mjs'
import { closePanel, paintHiddenWindow, panelWindow, setIdleSeconds, until } from './windows.mjs'

const account = { id: id(), name: 'Sample', handle: 'fixture', badge: 'F', color: '#0055ff' }
const other = { ...account, id: id(), handle: 'other', name: 'Other' }
const column = (profile, kind = 'home') => makeColumn(profile, kind, { ...defaults, refreshSeconds: 0 })

async function run(columns, sharedTimeline, check, setup = installPages) {
  const dir = await mkdtemp(path.resolve('.test-shared-'))
  const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
  const app = await _electron.launch({
    env,
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
  })
  try {
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
    const page = await app.firstWindow()
    await setIdleSeconds(app, 0)
    await paintHiddenWindow(app, page)
    const state = register(register(initialState(), account), other)
    state.prefs = { ...state.prefs, pinToolbar: true, sharedTimeline }
    state.decks[0].pinSidebar = true
    state.decks[0].columns = columns
    await setup(app, state.profiles)
    assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
    await page.reload()
    page.setDefaultTimeout(10000)
    await check(app, page)
  } finally {
    await app.close()
  }
}

async function installPages(app, profiles) {
  await app.evaluate(({ session }, profiles) => {
    globalThis.testDeck.setContentSize(1300, 740)
    globalThis.homeRequests = 0
    for (const { id, handle } of profiles) {
      session.fromPartition('persist:deck-' + id).protocol.handle('https', (req) => {
        const url = new URL(req.url)
        if (url.origin !== 'https://x.com' || url.pathname === '/favicon.ico')
          return new Response('', { status: 404 })
        if (url.pathname === '/home') globalThis.homeRequests++
        const post = (n, lang) => `<div data-testid="cellInnerDiv"><article data-testid="tweet">
            <a href="/${handle}/status/${n}"><time>4m</time></a>
            <div data-testid="tweetText" lang="${lang}">${handle} ${url.pathname} ${lang} #${n}</div>
          </article></div>`
        const rows = Array.from({ length: 32 }, (_, i) => post(i + 1, i % 2 ? 'en' : 'ja')).join('')
        return new Response(
          `<!doctype html><main data-testid="primaryColumn"><div role="tablist"><button role="tab" aria-selected="true">For you</button></div>${rows}</main>
            <script>window.appendPosts=()=>document.querySelector('main').insertAdjacentHTML('beforeend',
              ${JSON.stringify(post(33, 'ja') + post(34, 'en'))})</script>`,
          {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          },
        )
      })
    }
  }, profiles)
}

function loaded(app, count) {
  return until(
    () =>
      app.evaluate(({ webContents }, n) => {
        const guests = webContents.getAllWebContents().filter((wc) => wc.getURL().startsWith('https://x.com/'))
        return guests.length === n && guests.every((wc) => !wc.isLoading())
      }, count),
    'Expected ' + count + ' loaded X guests',
    60000,
  )
}

async function verifyViewport() {
  const home = column(account)
  const search = makeColumn(account, 'search', defaults, queryUrl('fixture', true))
  await run([home, search], true, async (app, page) => {
    await loaded(app, 2)
    const sizes = await app.evaluate(async ({ webContents }) => {
      const guests = webContents.getAllWebContents().filter((wc) => wc.getURL().startsWith('https://x.com/'))
      return Promise.all(guests.map((wc) => wc.executeJavaScript('[location.pathname, innerWidth, innerHeight]')))
    })
    for (const [path, width, height] of sizes) assert.ok(width && height, path + ' has an empty viewport')
    for (const tile of [home, search]) {
      const feed = page.locator('#feed-' + tile.id)
      await feed.getByText('fixture /' + tile.kind + ' ja #1', { exact: true }).waitFor()
    }
  })
}

async function verify() {
  const filtered = (lang) => ({
    ...column(account),
    filter: { languages: [lang], regions: [], showRegion: false },
  })
  const columns = [filtered('ja'), filtered('en'), column(other), column(account, 'bookmarks')]
  await run(columns, undefined, async (app, page) => {
    const [ja, en, second, bookmarks] = columns.map((c) => page.locator('#web-' + c.id + ' .shared-timeline'))
    async function toggle(on) {
      await page.getByRole('button', { name: '設定', exact: true }).click()
      const settings = await panelWindow(app, 'settings')
      await settings.getByRole('button', { name: '更新と通信', exact: true }).click()
      const input = settings.locator('#shared-timeline')
      assert.equal(await input.isChecked(), !on)
      await input.setChecked(on)
      await until(
        () => page.evaluate(async (on) => (await window.deck.boot()).state.prefs.sharedTimeline === on, on),
        'Setting was not saved',
      )
      await closePanel(app, '閉じる', 'settings')
    }
    await loaded(app, 4)
    await toggle(true)
    await ja.getByText('fixture /home ja #1', { exact: true }).waitFor()
    await en.getByText('fixture /home en #2', { exact: true }).waitFor()
    await second.getByText('other /home ja #1', { exact: true }).waitFor()
    await bookmarks.getByText('fixture /i/bookmarks ja #1', { exact: true }).waitFor()
    await loaded(app, 3)
    assert.doesNotMatch(await ja.innerText(), /\/home en|other/)
    assert.doesNotMatch(await en.innerText(), /\/home ja|other/)
    assert.doesNotMatch(await second.innerText(), /fixture/)
    await ja.evaluate((el) => (el.scrollTop = 150))
    const top = (tile) => tile.evaluate((el) => el.scrollTop)
    assert.ok((await top(ja)) > 0)
    assert.equal(await top(en), 0)
    await app.evaluate(() => globalThis.testDeck.setContentSize(860, 740))
    await until(() => page.evaluate(() => innerWidth === 860), 'Window did not resize')
    await en.evaluate((el) => {
      const surface = el.closest('.surface')
      surface.scrollLeft += el.getBoundingClientRect().left - surface.getBoundingClientRect().left + 4
    })
    await until(
      () =>
        ja.evaluate(
          (el) => el.getBoundingClientRect().right <= el.closest('.surface').getBoundingClientRect().left,
        ),
      'First tile is still visible',
    )
    await until(
      () =>
        app.evaluate(
          ({ session }, profile) =>
            globalThis.testDeck.contentView.children.some((host) => {
              const guest = host.children[0]?.webContents
              return (
                host.getVisible() &&
                guest?.session === session.fromPartition('persist:deck-' + profile) &&
                guest.getURL() === 'https://x.com/home'
              )
            }),
          account.id,
        ),
      'Shared Home source stopped while the second tile was visible',
    )
    await app.evaluate(({ session, webContents }, profile) => {
      const partition = session.fromPartition('persist:deck-' + profile)
      const home = webContents
        .getAllWebContents()
        .find((wc) => wc.session === partition && wc.getURL() === 'https://x.com/home')
      return home.executeJavaScript('window.appendPosts()')
    }, account.id)
    await ja.getByText('fixture /home ja #33', { exact: true }).waitFor()
    await en.getByText('fixture /home en #34', { exact: true }).waitFor()
    assert.doesNotMatch(await second.innerText(), /#33|#34/)
    await app.evaluate(() => globalThis.testDeck.setContentSize(1300, 740))
    const requests = () => app.evaluate(() => globalThis.homeRequests)
    const before = await requests()
    await page.reload()
    await ja.getByText('fixture /home ja #33', { exact: true }).waitFor()
    assert.equal(await requests(), before)
    await page.getByRole('button', { name: '全タイルを更新' }).click()
    await en.getByText('fixture /home en #34', { exact: true }).waitFor({ state: 'detached' })
    await loaded(app, 3)
    await en.getByText('fixture /home en #2', { exact: true }).waitFor()
    assert.equal(await requests(), before + 2)
    await en.locator('article button').first().click()
    await until(
      () =>
        app.evaluate(({ webContents }) =>
          webContents.getAllWebContents().some((wc) => wc.getURL() === 'https://x.com/fixture/status/2'),
        ),
      'Post detail did not open',
    )
    await closePanel(app, '閉じる', 'search')
    const beforeOriginal = await requests()
    await ja.locator('.open-original').click()
    await ja.waitFor({ state: 'detached' })
    await loaded(app, 4)
    assert.equal(await requests(), beforeOriginal + 1)
    await en.getByText('fixture /home en #2', { exact: true }).waitFor()
    assert.ok(await second.isVisible())
    await app.evaluate(({ session, webContents }, profile) => {
      const partition = session.fromPartition('persist:deck-' + profile)
      const home = webContents
        .getAllWebContents()
        .find((wc) => wc.session === partition && wc.getURL() === 'https://x.com/home')
      return home.executeJavaScript("history.pushState(null, '', '/i/flow/login')")
    }, other.id)
    await second.locator('article').first().waitFor({ state: 'detached' })
    assert.ok(await second.locator('.open-original').isVisible())
    assert.ok(await en.isVisible())
    await toggle(false)
    await page.locator('.shared-timeline').first().waitFor({ state: 'detached' })
    await loaded(app, 4)
  })
}

async function installTrafficPages(app) {
  await app.evaluate(async ({ session, WebContentsView }, profile) => {
    const reference = session.fromPartition('reference')
    const shared = session.fromPartition('persist:deck-' + profile)
    globalThis.traces = { plain: [], shared: [] }
    const html = `<!doctype html><main>
      <div role="tablist"><button role="tab" aria-selected="true">For you</button></div>
      <article data-testid="tweet"><a href="/fixture/status/1"><time>now</time></a>
        <div data-testid="tweetText">Loading</div></article></main>
      <script>
        for (const type of ['wheel', 'click']) document.addEventListener(type, () => fetch('/unexpected-' + type))
        async function load() {
          const first = await (await fetch('/bootstrap')).text()
          const second = first === 'left' ? 'right' : 'left'
          await Promise.all([fetch('/' + first), fetch('/' + second)])
          await fetch('/joined')
          document.querySelector('[data-testid=tweetText]').textContent = 'Joined'
        }
        window.done = load()
      </script>`
    for (const [name, partition] of [
      ['plain', reference],
      ['shared', shared],
    ]) {
      partition.protocol.handle('https', async (request) => {
        const log = globalThis.traces[name]
        log.push(request.method + ' ' + request.url)
        if (request.url === 'https://x.com/home')
          return new Response(html, { headers: { 'Content-Type': 'text/html' } })
        if (request.url === 'https://x.com/bootstrap') return new Response(name === 'plain' ? 'left' : 'right')
        if (name === 'shared' && request.url === 'https://x.com/right')
          await new Promise((resolve) => {
            globalThis.releaseRead = resolve
          })
        return new Response('ok')
      })
    }
    const view = new WebContentsView({ webPreferences: { session: reference } })
    try {
      await view.webContents.loadURL('https://x.com/home')
      await view.webContents.executeJavaScript('window.done')
    } finally {
      view.webContents.close()
    }
  }, account.id)
}

async function verifyTraffic() {
  const columns = [column(account), column(account)]
  for (const tile of columns) tile.refreshSeconds = 5
  await run(
    columns,
    true,
    async (app, page) => {
      const traces = () => app.evaluate(() => globalThis.traces)
      const expected = (...paths) => paths.map((path) => 'GET https://x.com/' + path)
      await page.locator('.shared-timeline').getByText('Loading', { exact: true }).nth(1).waitFor()
      await until(async () => (await traces()).shared.length >= 4, 'Missing parallel requests')
      const start = expected('home', 'bootstrap')
      const parallel = expected('left', 'right')
      const { plain } = await traces()
      assert.deepEqual(plain.slice(0, 2), start)
      assert.deepEqual(plain.slice(2, 4).sort(), parallel)
      assert.deepEqual(plain.slice(4), expected('joined'))
      await page.getByRole('button', { name: '全タイルを更新' }).click()
      await wait(5500)
      const blocked = (await traces()).shared
      assert.deepEqual(blocked.slice(0, 2), start)
      assert.deepEqual(blocked.slice(2).sort(), parallel)
      console.log('Reference and shared request order:', plain.slice(2, 4), blocked.slice(2))
      await app.evaluate(() => globalThis.releaseRead())
      await page.locator('.shared-timeline').getByText('Joined', { exact: true }).nth(1).waitFor()
      assert.deepEqual((await traces()).shared, [...blocked, ...expected('joined')])
    },
    installTrafficPages,
  )
}

async function installReloadPages(app, profiles) {
  await app.evaluate(({ session }, profiles) => {
    globalThis.testDeck.setContentSize(1580, 740)
    globalThis.loads = { fixture: [], other: [], stopped: [] }
    for (const { id, handle } of profiles) {
      session.fromPartition('persist:deck-' + id).protocol.handle('https', async (req) => {
        const path = new URL(req.url).pathname
        if (path === '/i/api/graphql/test/HomeTimeline') return new Response('', { status: 429 })
        if (path === '/live_pipeline/events')
          return new Response(new ReadableStream(), { headers: { 'Content-Type': 'text/event-stream' } })
        if (path === '/feed') {
          await new Promise((resolve) => {
            globalThis.resumeFeed = resolve
          })
          return new Response('ok')
        }
        if (!['/home', '/i/bookmarks'].includes(path)) return new Response('', { status: 404 })
        const name = path === '/home' ? handle : 'stopped'
        const n = globalThis.loads[name].push(Date.now())
        if (globalThis.failAt?.[name] === n) return Response.error()
        const rows = Array.from(
          { length: 40 },
          (_, i) =>
            `<article data-testid="tweet"><a href="/fixture/status/${i + 1}"><time>now</time></a>
            <div data-testid="tweetText">${name} v${n} #${i}</div></article>`,
        ).join('')
        const delay = !globalThis.failAt && name === 'fixture' && n === 2
        const html = `<!doctype html><main><div role="tablist"><button role="tab" aria-selected="true">For you</button></div>
          ${delay ? '' : rows}</main><script>
          fetch('/live_pipeline/events').then(response => response.text())
          ${delay ? "fetch('/feed').then(() => document.querySelector('main').insertAdjacentHTML('beforeend'," + JSON.stringify(rows) + '))' : ''}
          ${name === 'other' ? "fetch('/i/api/graphql/test/HomeTimeline')" : ''}
          </script>`
        return new Response(html, { headers: { 'Content-Type': 'text/html' } })
      })
    }
  }, profiles)
}

async function verifyRecovery() {
  await run(
    [column(account), column(account), column(account, 'bookmarks')],
    true,
    async (app, page) => {
      const feeds = page.locator('.shared-timeline')
      const reload = () => page.getByRole('button', { name: '全タイルを更新' }).click()
      await feeds.getByText('stopped v1 #0', { exact: true }).waitFor()
      await reload()
      await feeds.getByText('fixture v2 #0', { exact: true }).nth(1).waitFor()
      assert.equal(await feeds.getByText('stopped v1 #0', { exact: true }).count(), 1)
      await reload()
      await feeds.getByText('stopped v3 #0', { exact: true }).waitFor()
      assert.deepEqual(await app.evaluate(() => [loads.fixture.length, loads.stopped.length]), [3, 3])
    },
    async (app, profiles) => {
      await installReloadPages(app, profiles)
      await app.evaluate(() => (globalThis.failAt = { fixture: 1, stopped: 2 }))
    },
  )
}

async function verifyReload() {
  const timed = (profile) => ({ ...column(profile), refreshSeconds: 5 })
  const columns = [timed(account), timed(account), column(account, 'bookmarks'), timed(other)]
  await run(
    columns,
    true,
    async (app, page) => {
      const loads = () => app.evaluate(() => globalThis.loads)
      const guest = () =>
        app.evaluate(
          ({ webContents, session }, id) =>
            webContents
              .getAllWebContents()
              .filter(
                (w) =>
                  w.session === session.fromPartition('persist:deck-' + id) && w.getURL() === 'https://x.com/home',
              )
              .map((w) => w.id),
          account.id,
        )
      const feeds = page.locator('.shared-timeline')
      const positions = () => feeds.evaluateAll((els) => els.slice(0, 2).map((el) => el.scrollTop))
      await feeds.getByText('fixture v1 #0', { exact: true }).nth(1).waitFor()
      await loaded(app, 3)
      const source = await guest()
      assert.equal(source.length, 1)
      await feeds.evaluateAll((els) => {
        els[0].scrollTop = 120
        els[1].scrollTop = 300
      })
      await until(() => app.evaluate(() => !!globalThis.resumeFeed), 'Automatic reload did not start')
      const [first, second] = (await loads()).fixture
      assert.ok(second - first >= 5000)
      await page.keyboard.press('F5')
      await wait(5500)
      assert.equal((await loads()).fixture.length, 2)
      assert.deepEqual(await positions(), [120, 300])
      assert.equal(await feeds.getByText('fixture v1 #0', { exact: true }).count(), 2)
      await app.evaluate(() => globalThis.resumeFeed())
      await feeds.getByText('fixture v2 #0', { exact: true }).nth(1).waitFor()
      assert.deepEqual(await positions(), [120, 300])
      await setIdleSeconds(app, 7200)
      await wait(6200)
      assert.equal((await loads()).fixture.length, 2)
      await app.evaluate(() => globalThis.testDeck.setContentSize(620, 740))
      await feeds.last().evaluate((el) => {
        el.closest('.surface').scrollLeft = 10000
      })
      await until(
        () =>
          feeds
            .nth(1)
            .evaluate(
              (el) => el.getBoundingClientRect().right <= el.closest('.surface').getBoundingClientRect().left,
            ),
        'Shared source still visible',
      )
      await setIdleSeconds(app, 0)
      await wait(6200)
      assert.equal((await loads()).fixture.length, 2)
      await feeds.first().evaluate((el) => {
        el.closest('.surface').scrollLeft = 0
      })
      await feeds.getByText('fixture v3 #0', { exact: true }).nth(1).waitFor()
      assert.deepEqual(await guest(), source)
      const log = await loads()
      assert.equal(log.fixture.length, 3)
      assert.equal(log.stopped.length, 1)
      assert.equal(log.other.length, 1)
      await page.getByRole('button', { name: '全タイルを更新' }).click()
      await feeds.getByText('fixture v4 #0', { exact: true }).nth(1).waitFor()
      await feeds.getByText('stopped v2 #0', { exact: true }).waitFor()
      await wait(1200)
      const manual = await loads()
      assert.equal(manual.fixture.length, 4)
      assert.equal(manual.other.length, 1)
      assert.equal(manual.stopped.length, 2)
      assert.deepEqual(await guest(), source)
      console.log('Shared reload, idle, visibility, zero interval and 429 passed', manual)
    },
    installReloadPages,
  )
}

async function benchmark(count, shared) {
  const columns = Array.from({ length: count }, () => column(account))
  await run(columns, shared, async (app, page) => {
    await loaded(app, shared ? 1 : count)
    if (shared)
      await until(
        async () =>
          (await page.locator('.shared-timeline').getByText('fixture /home ja #1', { exact: true }).count()) ===
          count,
        'Some columns have no posts',
      )
    await wait(1000)
    const metrics = () => app.evaluate(({ app }) => app.getAppMetrics())
    await metrics()
    await wait(2000)
    const processes = await metrics()
    const result = await app.evaluate(async ({ webContents }) => {
      const guests = webContents.getAllWebContents().filter((wc) => wc.getURL() === 'https://x.com/home')
      const rows = await Promise.all(
        guests.map((wc) => wc.executeJavaScript("document.querySelectorAll('article').length")),
      )
      return { requests: globalThis.homeRequests, guests: guests.length, rows }
    })
    assert.equal(result.guests, shared ? 1 : count)
    assert.equal(result.requests, result.guests)
    assert.ok(result.rows.every((n) => n === 32))
    console.log({
      count,
      shared,
      requests: result.requests,
      guests: result.guests,
      workingSetMiB: Math.round(processes.reduce((sum, p) => sum + p.memory.workingSetSize, 0) / 1024),
      cpuPercent: processes.reduce((sum, p) => sum + p.cpu.percentCPUUsage, 0),
    })
  })
}

if (process.argv.includes('--bench')) {
  for (const count of [4, 24]) for (const shared of [false, true]) await benchmark(count, shared)
} else {
  await verifyViewport()
  await verifyRecovery()
  await verifyTraffic()
  await verifyReload()
  await verify()
  console.log('shared timeline passed')
}
