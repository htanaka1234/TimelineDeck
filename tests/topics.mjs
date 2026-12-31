import { changedHere, resetSection } from './windows.mjs'
import { executablePath } from './executable.mjs'
// The real Electron views run against a local snooze menu and notifications in an isolated account.
import { closePanel, paintHiddenWindow, panelWindow, panelClick, setIdleSeconds, until } from './windows.mjs'
import assert from 'node:assert/strict'
import { _electron } from 'playwright-core'
import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { initialState, register, makeColumn, defaults, id } from '@timelinedeck/core/model'
const root = await mkdtemp(path.resolve('.test-topics-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + root],
  env,
})
try {
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), root)
  await setIdleSeconds(app, 0)
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  const profile = { id: id(), handle: 'fixture', name: 'Test', badge: 'T', color: '#3388cc' }
  const other = { ...profile, id: id(), name: 'Secondary', handle: 'other', snoozedTopics: ['gaming'] }
  const state = register(register(initialState(), profile), other)
  const make = (url) => makeColumn(profile, 'url', { ...defaults, refreshSeconds: 0 }, url)

  const home = make('https://x.com/home')
  const notices = make('https://x.com/notifications')
  state.decks[0].columns = [home, notices]
  await app.evaluate(({ BrowserWindow, session }, profile) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.setContentSize(1060, 700)
    session.fromPartition('persist:deck-' + profile).protocol.handle('https', (req) => {
      const url = new URL(req.url)
      if (url.origin !== 'https://x.com') return new Response('', { status: 403 })
      const html =
        url.pathname === '/home'
          ? `
      <div data-testid="TopNavBar"><nav><div role="tablist">
      <div role="tab" aria-selected="true" onclick="openMenu()">おすすめ<svg></svg></div>
      </div></nav></div><main><article>Home</article></main>
      <script>
      function openMenu(){
        const dialog=document.createElement('div')
        dialog.setAttribute('role','dialog')
        dialog.innerHTML='スヌーズするトピック<button aria-label="閉じる" onclick="this.parentElement.remove()"></button>'
        document.body.append(dialog)
        if (!localStorage.menuOpened) {
          localStorage.menuOpened='yes'
          return
        }
        const save=document.createElement('button')
        save.textContent='リセット'
        const pending=new Map()
        for(const name of ['ゲーム','AI','スポーツ']){
          const row=document.createElement('div')
          row.innerHTML=name+'<div><input type="checkbox" role="switch"></div>'
          dialog.append(row)
          const toggle=row.querySelector('input')
          toggle.checked=localStorage.getItem(name)==='yes'
          toggle.onchange=()=>{
            pending.set(name,toggle.checked)
            save.textContent='スヌーズ '+pending.size+' トピック'
          }
        }
        save.onclick=()=>{
          if(!pending.size) localStorage.history='reset'
          for(const [name,checked] of pending){
            localStorage.setItem(name,checked?'yes':'no')
            localStorage.history=(localStorage.history||'')+name
          }
          dialog.remove()
        }
        dialog.append(save)
      }
      </script>`
          : `
      <!-- Start with unread items. Raising the badge after the first observation
           requests a reload, which is tested separately below. -->
      <a href="/notifications" data-testid="AppTabBar_Notifications_Link"><span>2</span></a>
      <main style="min-height:2400px"></main>
      <script>
      window.read=0
      const link=document.querySelector('a')
      link.onclick=e=>{
        e.preventDefault()
        if(document.querySelector('[data-testid=notification]')){
          read++
          link.firstElementChild.textContent=''
        }
      }
      window.insert=()=>{
        document.querySelector('main').innerHTML='<article><div data-testid="notification"><div style="display:flex;gap:8px">'+
          '<div style="width:40px"><svg width="30" height="30"></svg></div><div style="flex:1"><div>'+
          '<div style="height:32px"><div data-testid="UserAvatar-Container"></div></div>'+
          '<div>Liked your post</div><div data-testid="tweetText" style="max-width:100%">Notification text</div></div></div></div></div></article>'
        scrollTo(0,75)
        setTimeout(()=>{ scrollTo(0,113); window.lateOffset=scrollY },650)
      }
      </script>`
      return new Response('<!DOCTYPE html><meta charset="utf-8">' + html, {
        headers: { 'content-type': 'text/html' },
      })
    })
  }, profile.id)
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
  await page.reload()
  await page.waitForSelector('#web-' + notices.id)
  const guest = (col, expr) =>
    app.evaluate(
      ({ BrowserWindow }, [url, code]) => {
        const wc = globalThis.testDeck.contentView.children
          .map((v) => v.children[0]?.webContents)
          .find((w) => w?.getURL() === url)
        if (!wc || wc.isLoading()) return null
        return wc.executeJavaScript(code)
      },
      [col.url, expr],
    )
  await until(() => guest(notices, '!!window.insert'), 'Missing notification fixture')
  assert.equal(await guest(notices, 'link.textContent'), '2', 'Unread badge must precede the first row')
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit('hide')
  })
  assert.equal(await guest(notices, 'insert();scrollY'), 75)
  await until(() => guest(notices, 'window.lateOffset===113 && scrollY===0'), 'Notification offset not restored')
  assert.deepEqual(await guest(notices, '[window.lateOffset,scrollY]'), [113, 0])
  assert.equal(await guest(notices, 'read'), 0)
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit('show')
  })
  await until(() => guest(notices, 'read===1'), 'Displayed notifications were not acknowledged')
  assert.equal(await guest(notices, 'link.textContent'), '')
  // X can restore a saved offset long after the first notification was rendered.
  await wait(5000)
  await guest(notices, 'scrollTo(0,145)')
  await until(() => guest(notices, 'scrollY===0'), 'Late notification offset was retained', 2000)
  await guest(
    notices,
    `window.list=document.querySelector('main')
    list.style.cssText='height:400px;overflow:auto'
    list.firstElementChild.style.height='2400px'
    list.scrollTop=55`,
  )
  await until(
    () =>
      guest(
        notices,
        'list.scrollTop===0 && document.querySelector("[data-testid=notification]").getBoundingClientRect().top>=0',
      ),
    'The first notification is clipped inside the list',
    2000,
  )
  await guest(notices, 'dispatchEvent(new WheelEvent("wheel",{deltaY:250}));list.scrollTop=72')
  await wait(250)
  assert.equal(await guest(notices, 'list.scrollTop'), 72, 'The list ignored reader input')
  await guest(notices, 'list.style.cssText="min-height:2400px";scrollTo(0,250)')
  await wait(450)
  assert.equal(await guest(notices, 'scrollY'), 250, 'Startup correction fought the reader')
  const offsets = () =>
    guest(
      notices,
      `(()=>{
    const row=document.querySelector('[data-testid=notification]').firstElementChild
    return Array.from(row.children[1].firstElementChild.children,el=>el.getBoundingClientRect().left-row.getBoundingClientRect().left)
  })()`,
    )
  assert.deepEqual(await offsets(), [48, 0, 0])
  assert.ok(
    await guest(
      notices,
      `(()=>{
    const text=document.querySelector('[data-testid=tweetText]')
    return text.getBoundingClientRect().right===text.parentElement.getBoundingClientRect().right
  })()`,
    ),
    'The old max-width clipped notification text',
  )
  await page.getByRole('button', { name: '設定', exact: true }).first().click()
  const settings = await panelWindow(app, 'settings')
  await panelClick(app, 'タイルの既定値', 'settings')
  // Accounts without their own selection follow the default as it changes.
  const selections = async () =>
    page.evaluate(async () => {
      const { profiles, prefs } = (await window.deck.boot()).state
      return profiles.map((p) => {
        const own = p.overrides ? p.overrides.active.snoozedTopics : p.snoozedTopics
        return [!!own, (own ?? prefs.defaultSnoozedTopics).join()]
      })
    })
  const inherit = async (index) => {
    await panelClick(app, 'アカウント', 'settings')
    await settings.getByRole('button', { name: '編集', exact: true }).nth(index).click()
    await settings.getByRole('tab', { name: 'タイルの既定値' }).click()
    await resetSection(settings, 'snoozedTopics')
    await panelClick(app, 'タイルの既定値', 'settings')
  }
  assert.equal(await settings.locator('.topics input').count(), 9)
  await settings.getByRole('checkbox', { name: 'スポーツ', exact: true }).check()
  await settings.getByRole('checkbox', { name: 'AI', exact: true }).check()
  await until(
    async () =>
      JSON.stringify(await selections()) ===
      JSON.stringify([
        [false, 'sports,ai'],
        [true, 'gaming'],
      ]),
    'The account without a selection did not follow the default',
  )
  await inherit(1)
  await until(
    async () => (await selections()).every(([own, topics]) => !own && topics === 'sports,ai'),
    'Defaults did not replace all account selections',
  )
  const history = () => guest(home, 'localStorage.history||""')
  const finished = () =>
    app.evaluate(
      ({ webContents }) =>
        webContents.getAllWebContents().filter((w) => w.getURL() === 'https://x.com/home').length === 1,
    )
  await until(() => guest(home, 'localStorage.menuOpened'), 'Snooze menu did not open')
  await app.evaluate(() => globalThis.testDeck.emit('hide'))
  await until(finished, 'Hidden snooze view not released')
  assert.equal(await history(), '')
  await guest(home, 'localStorage.setItem("スポーツ","yes")')
  await app.evaluate(() => globalThis.testDeck.emit('show'))
  await until(async () => (await history()) === 'AI', 'Only the expired selected switch should be enabled', 20000)
  assert.equal(await guest(home, '!!document.querySelector("[role=dialog]")'), false)
  await guest(home, 'localStorage.removeItem("AI"); localStorage.setItem("スポーツ","no")')
  await app.evaluate(({ ipcMain }) => {
    const wc = globalThis.testDeck.contentView.children
      .map((v) => v.children[0]?.webContents)
      .find((w) => w?.getURL() === 'https://x.com/home')
    ipcMain.emit('guest', { sender: wc, senderFrame: wc.mainFrame }, 'snooze-change', '')
  })
  await until(async () => (await history()) === 'AIスポーツAI', 'Snoozes were not renewed after expiry', 20000)
  await until(finished, 'Renewal view not released')
  await panelClick(app, 'アカウント', 'settings')
  await settings.getByRole('button', { name: '編集', exact: true }).first().click()
  await settings.getByRole('tab', { name: 'タイルの既定値' }).click()
  await settings.getByRole('checkbox', { name: 'AI', exact: true }).uncheck()
  await until(() => changedHere(settings, 'snoozedTopics'), 'The account did not keep its own topics')
  await settings.getByRole('checkbox', { name: 'スポーツ', exact: true }).uncheck()
  await until(async () => (await selections())[0][0], 'Per-account selections did not save')
  assert.deepEqual(await selections(), [
    [true, ''],
    [false, 'sports,ai'],
  ])
  await panelClick(app, 'タイルの既定値', 'settings')
  assert.equal(await settings.locator('.topics input:checked').count(), 2)
  await settings.getByRole('checkbox', { name: 'AI', exact: true }).uncheck()
  await settings.getByRole('checkbox', { name: 'スポーツ', exact: true }).uncheck()
  await inherit(0)
  await until(
    async () => (await selections()).every(([own, topics]) => !own && topics === ''),
    'An empty default did not clear all selections',
  )
  await closePanel(app, '閉じる', 'settings')
  assert.equal(await guest(notices, 'scrollY'), 250, 'A settings change restarted the initial scroll correction')
  assert.equal(await history(), 'AIスポーツAI')
  assert.equal(await guest(notices, 'read'), 1)
  console.log(
    'Snoozes renew only selected, expired topics. Visible notifications were widened and acknowledged once.',
  )

  // Separate fixtures keep the counts in the real web contents, including
  // the staged page. Reloading one column must not reload its neighbours.
  const a = { ...profile, id: id() }
  const b = { ...other, id: id(), snoozedTopics: [] }
  const watched = register(register(initialState(), a), b)
  const column = (account, route, seconds = 300) =>
    makeColumn(account, 'url', { ...defaults, refreshSeconds: seconds }, 'https://x.com/' + route)
  const inbox = column(a, 'notifications')
  const source = column(a, 'home', 0)
  const separate = column(b, 'notifications?account=other')
  const zeroInterval = column(a, 'notifications?off=1', 0)
  watched.decks[0].columns = [inbox, source, separate, zeroInterval]
  await app.evaluate(
    ({ session, BrowserWindow }, ids) => {
      globalThis.testDeck.setContentSize(1400, 700)
      for (const id of ids) {
        const visits = new Map()
        session.fromPartition('persist:deck-' + id).protocol.handle('https', (req) => {
          const url = new URL(req.url)
          if (url.origin !== 'https://x.com') return new Response('', { status: 403 })
          const n = (visits.get(req.url) || 0) + 1
          visits.set(req.url, n)
          return new Response(
            `<!DOCTYPE html><meta charset="utf-8"><title>${n}</title>
          <header role="banner"><a href="/notifications" data-testid="AppTabBar_Notifications_Link"><span></span></a></header>
          <main style="height:2500px"><article data-testid="notification">Visit ${n}</article></main>
          <script>
          window.visit=${n}; window.read=0
          window.badge=document.querySelector('a span')
          if(location.pathname==='/home')badge.setAttribute('aria-label','未読２件')
          document.querySelector('a').onclick=e=>{e.preventDefault();read++;badge.textContent=''}
          </script>`,
            { headers: { 'content-type': 'text/html' } },
          )
        })
      }
    },
    [a.id, b.id],
  )
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), watched))
  await page.reload()
  await page.waitForSelector('#web-' + inbox.id)
  // Read the displayed page's revision synchronously. An asynchronous
  // script in the old renderer can race its disposal during the swap.
  const visits = () =>
    app.evaluate(
      ({ BrowserWindow }, urls) => {
        const hosts = globalThis.testDeck.contentView.children
        const contents = hosts.filter((v) => v.getVisible()).map((v) => v.children[0]?.webContents)
        return urls.map((url) => Number(contents.find((w) => w?.getURL() === url)?.getTitle()))
      },
      watched.decks[0].columns.map((c) => c.url),
    )
  await until(async () => (await visits()).every((v) => v === 1), 'Missing notification badge fixtures')
  await wait(1400)
  await guest(source, 'badge.setAttribute("aria-label","1 unread notification")')
  await wait(1300)
  assert.deepEqual(await visits(), [1, 1, 1, 1])
  await guest(inbox, 'document.documentElement.dispatchEvent(new MouseEvent("mouseenter"))')
  await guest(source, 'badge.setAttribute("aria-label","未読３件")')
  await guest(inbox, 'badge.textContent="３"')
  await wait(1700)
  assert.deepEqual(await guest(inbox, '[visit,read]'), [1, 0])
  await guest(inbox, 'document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))')
  await until(async () => (await visits())[0] === 2, 'No notification refresh after hover')
  await wait(1700)
  assert.deepEqual(await visits(), [2, 1, 1, 2])
  await guest(source, 'badge.setAttribute("aria-label","3 unread notifications")')
  await wait(1300)
  assert.deepEqual(await visits(), [2, 1, 1, 2])
  await guest(
    inbox,
    'dispatchEvent(new WheelEvent("wheel",{deltaY:250}));scrollTo(0,250);badge.textContent="４＋"',
  )
  await wait(1500)
  assert.deepEqual(await guest(inbox, '[visit,scrollY,read]'), [2, 250, 0])
  await guest(inbox, 'scrollTo(0,0)')
  await until(async () => {
    const counts = await visits()
    return counts[0] === 3 && counts[3] === 3
  }, 'The notification page did not observe its own badge')
  await setIdleSeconds(app, 3700)
  await page.waitForSelector('#col-' + inbox.id + ' .auto-status[data-state=idle]', { state: 'attached' })
  await guest(source, 'badge.setAttribute("aria-label","10 unread notifications")')
  await wait(1400)
  assert.deepEqual(await visits(), [3, 1, 1, 3])
  await setIdleSeconds(app, 0)
  await until(async () => (await visits())[0] === 4, 'An unread increase was lost during idle')
  await wait(1500)
  assert.deepEqual(await visits(), [4, 1, 1, 4])
  console.log('Unread increases refresh the matching account even at a zero interval, and wait for the reader.')
} finally {
  await app.close()
}
