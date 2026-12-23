import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { executablePath } from './executable.mjs'
import { closePanel, paintHiddenWindow, panelWindow, setIdleSeconds, until } from './windows.mjs'

const account = { id: id(), name: 'Sample', handle: 'fixture', badge: 'F', color: '#0055ff' }
const other = { ...account, id: id(), handle: 'other', name: 'Other' }
const column = (profile, kind = 'home') => makeColumn(profile, kind, { ...defaults, refreshSeconds: 0 })

async function run(columns, sharedTimeline, check) {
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
            `<!doctype html><main data-testid="primaryColumn">${rows}</main>
            <script>window.appendPosts=()=>document.querySelector('main').insertAdjacentHTML('beforeend',
              ${JSON.stringify(post(33, 'ja') + post(34, 'en'))})</script>`,
            {
              headers: { 'content-type': 'text/html; charset=utf-8' },
            },
          )
        })
      }
    }, state.profiles)
    assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
    await page.reload()
    page.setDefaultTimeout(10000)
    await check(app, page)
  } finally {
    await app.close()
  }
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
      await settings.getByRole('button', { name: '表示', exact: true }).click()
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
    await ja.locator('.open-original').click()
    await ja.waitFor({ state: 'detached' })
    await loaded(app, 4)
    await en.getByText('fixture /home en #2', { exact: true }).waitFor()
    assert.ok(await second.isVisible())
    await app.evaluate(({ session, webContents }, profile) => {
      const partition = session.fromPartition('persist:deck-' + profile)
      const home = webContents
        .getAllWebContents()
        .find((wc) => wc.session === partition && wc.getURL() === 'https://x.com/home')
      return home.executeJavaScript("history.pushState(null, '', '/i/flow/login')")
    }, other.id)
    await second.waitFor({ state: 'detached' })
    assert.ok(await en.isVisible())
    await toggle(false)
    await page.locator('.shared-timeline').first().waitFor({ state: 'detached' })
    await loaded(app, 4)
  })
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
  await verify()
  console.log('shared timeline passed')
}
