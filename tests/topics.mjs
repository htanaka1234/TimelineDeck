// The real Electron views run against a local snooze menu and notifications in an isolated account.
import { panelWindow, panelClick, setIdleSeconds } from './windows.mjs'
import assert from 'node:assert/strict'
import { _electron } from 'playwright-core'
import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { initialState, register, makeColumn, defaults, id } from '../src/model.ts'
const root = await mkdtemp(path.resolve('.test-topics-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/TimelineDeck-win32-x64/TimelineDeck.exe')
  : undefined
const app = await _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + root],
  env,
})
async function until(check, message, ms = 12000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (await check()) return
    await wait(80)
  }
  throw Error(message)
}
try {
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), root)
  await setIdleSeconds(app, 0)
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  const profile = { id: id(), handle: 'fixture', name: 'Test', badge: 'T', color: '#3388cc' }
  const other = { ...profile, id: id(), name: 'Secondary', handle: 'other', snoozedTopics: ['gaming'] }
  const state = register(register(initialState(), profile, defaults), other, defaults)
  const make = (url) => makeColumn(profile, 'url', { ...defaults, refreshSeconds: 0 }, url)

  const home = make('https://x.com/home')
  const notices = make('https://x.com/notifications')
  state.decks[0].columns = [home, notices]
  await app.evaluate(({ BrowserWindow, session }, profile) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.webContents.setBackgroundThrottling(false)
    win.setContentSize(1060, 700)
    session.fromPartition('persist:deck-' + profile).protocol.handle('https', (req) => {
      const url = new URL(req.url)
      if (url.origin !== 'https://x.com') return new Response('', { status: 403 })
      const html =
        url.pathname === '/home'
          ? `
      <main><nav><div role="tablist">
      <div role="tab" aria-selected="true" onclick="openMenu()">おすすめ<svg></svg></div>
      </div></nav><article>Home</article></main>
      <script>
      function openMenu(){
        const dialog=document.createElement('div')
        dialog.setAttribute('role','dialog')
        dialog.innerHTML='スヌーズするトピック<button aria-label="閉じる" onclick="this.parentElement.remove()"></button>'
        for(const name of ['ゲーム','AI','スポーツ']){
          const row=document.createElement('div')
          row.innerHTML=name+'<div><input type="checkbox" role="switch"></div>'
          dialog.append(row)
          const toggle=row.querySelector('input')
          toggle.checked=name==='スポーツ'||localStorage.getItem(name)==='yes'
          toggle.onchange=()=>{
            localStorage.setItem(name,toggle.checked?'yes':'no')
            localStorage.history=(localStorage.history||'')+name
          }
        }
        document.body.append(dialog)
      }
      </script>`
          : `
      <a href="/notifications" data-testid="AppTabBar_Notifications_Link"><span></span></a>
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
        link.firstElementChild.textContent='2'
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
  assert.ok(await page.evaluate((s) => window.deck.save(s), state))
  await page.reload()
  await page.waitForSelector('#web-' + notices.id)
  const guest = (col, expr) =>
    app.evaluate(
      ({ BrowserWindow }, [url, code]) => {
        const wc = BrowserWindow.getAllWindows()
          .find((w) => !w.getParentWindow())
          .contentView.children.map((v) => v.children[0]?.webContents)
          .find((w) => w?.getURL() === url)
        if (!wc || wc.isLoading()) return null
        return wc.executeJavaScript(code)
      },
      [col.url, expr],
    )
  await until(() => guest(notices, '!!window.insert'), 'Missing notification fixture')
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit('hide')
  })
  assert.equal(await guest(notices, 'insert();scrollY'), 75)
  await wait(1500)
  assert.deepEqual(await guest(notices, '[window.lateOffset,scrollY]'), [113, 0])
  assert.equal(await guest(notices, 'read'), 0)
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].emit('show')
  })
  await until(() => guest(notices, 'read===1'), 'Displayed notifications were not acknowledged')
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
  await page.keyboard.press('F9')
  await page.getByRole('button', { name: '設定', exact: true }).first().click()
  const settings = await panelWindow(app, 'settings')
  await panelClick(app, '表示', 'settings')
  const selections = async () =>
    page.evaluate(async () => (await window.deck.boot()).state.profiles.map((p) => p.snoozedTopics))
  const applyAll = settings.getByRole('button', { name: '全アカウントに適用' })
  assert.equal(await settings.locator('.topics input').count(), 9)
  await settings.getByRole('checkbox', { name: 'スポーツ', exact: true }).check()
  await settings.getByRole('checkbox', { name: 'AI', exact: true }).check()
  assert.deepEqual(await selections(), [[], ['gaming']])
  await applyAll.click()
  await until(
    async () => (await selections()).every((s) => s.join() === 'sports,ai'),
    'Defaults did not overwrite all accounts',
  )
  const history = () => guest(home, 'localStorage.history||""')
  await until(async () => (await history()) === 'AI', 'Only the expired selected switch should be enabled', 20000)
  const finished = () =>
    app.evaluate(
      ({ webContents }) =>
        webContents.getAllWebContents().filter((w) => w.getURL() === 'https://x.com/home').length === 1,
    )
  await until(finished, 'Snooze view not released')
  assert.equal(await guest(home, '!!document.querySelector("[role=dialog]")'), false)
  await guest(home, 'localStorage.removeItem("AI")')
  await app.evaluate(({ webContents, ipcMain }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
    ipcMain.emit('guest', { sender: wc, senderFrame: wc.mainFrame }, 'snooze-change', '')
  })
  await until(async () => (await history()) === 'AIAI', 'Snooze was not renewed after expiry', 20000)
  await until(finished, 'Renewal view not released')
  await panelClick(app, 'アカウント', 'settings')
  await settings.getByRole('button', { name: '編集', exact: true }).first().click()
  await settings.getByRole('checkbox', { name: 'AI', exact: true }).uncheck()
  await settings.getByRole('checkbox', { name: 'スポーツ', exact: true }).uncheck()
  await panelClick(app, '保存', 'settings')
  await until(async () => (await selections())[0].length === 0, 'Per-account selections did not save')
  assert.deepEqual(await selections(), [[], ['sports', 'ai']])
  await panelClick(app, '表示', 'settings')
  assert.equal(await settings.locator('.topics input:checked').count(), 2)
  await settings.getByRole('checkbox', { name: 'AI', exact: true }).uncheck()
  await settings.getByRole('checkbox', { name: 'スポーツ', exact: true }).uncheck()
  await applyAll.click()
  await until(
    async () => (await selections()).every((s) => s.length === 0),
    'An empty default did not clear all selections',
  )
  await panelClick(app, '閉じる', 'settings')
  assert.equal(await guest(notices, 'scrollY'), 250, 'A settings change restarted the initial scroll correction')
  assert.equal(await history(), 'AIAI')
  assert.equal(await guest(notices, 'read'), 1)
  console.log(
    'Snoozes renew only selected, expired topics. Visible notifications were widened and acknowledged once.',
  )
} finally {
  await app.close()
}
