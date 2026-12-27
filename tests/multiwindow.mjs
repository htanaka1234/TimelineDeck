import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { defaults, id, initialState, makeColumn, queryUrl, register } from '@timelinedeck/core/model'
import { closingWindow, paintHiddenWindow, panelWindow, until, setIdleSeconds, setNumber } from './windows.mjs'

const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const dir = await mkdtemp(path.resolve('.test-windows-'))

// Notify only this test process's own tray host. No desktop input or menu
// is generated. Electron 45 uses WM_APP+1, with 3 as its first icon ID.
async function testTrayClick(app) {
  const detached = await app.evaluate(({ app, Tray }) => {
    const k = process.mainModule.require(
      app.isPackaged ? process.resourcesPath + '/koffi.node' : app.getAppPath() + '/node_modules/koffi',
    )
    const user = k.load('user32.dll')
    const find = user.func('void *FindWindowExW(void *parent, void *after, const char16_t *cls, void *text)')
    const pid = user.func('uint32_t GetWindowThreadProcessId(void *h, _Out_ uint32_t *pid)')
    const send = user.func('intptr_t SendMessageW(void *hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
    let hwnd = null
    const ids = [0]
    do {
      hwnd = find(null, hwnd, 'Electron_NotifyIconHostWindow', null)
      if (!hwnd) throw Error('Test tray host not found')
      pid(hwnd, ids)
    } while (ids[0] !== process.pid)
    Tray.prototype.popUpContextMenu = function (menu, position) {
      globalThis.deckTray = this
      globalThis.trayMenu = menu
      globalThis.trayPoint = position
    }
    send(hwnd, 0x8001, 3, 0x204)
    const imm = k.load('imm32.dll')
    const context = imm.func('void *ImmGetContext(void *hwnd)')(hwnd)
    if (context) imm.func('int ImmReleaseContext(void *hwnd, void *imc)')(hwnd, context)
    return !context
  })
  assert.ok(detached, 'Tray host still has an input context')
  await until(
    () =>
      app.evaluate(() => Number.isInteger(globalThis.trayPoint?.x) && Number.isInteger(globalThis.trayPoint?.y)),
    'No menu anchor for tray right click',
  )
}

const file = path.join(dir, 'deck.json')
console.log('Profile:', dir)
const state = initialState()
const first = state.decks[0]
first.title = '日常'
state.prefs = { ...state.prefs, pinSidebar: true, pinToolbar: true }
const second = { id: id(), title: '仕事', primary: '', columns: [] }
state.decks.push(second)
await writeFile(file, JSON.stringify(state))
const launch = async (tray = false) => {
  const app = await _electron.launch({
    executablePath,
    args: [
      ...(executablePath ? [] : ['.']),
      ...(tray ? ['--test-tray'] : []),
      '--test-deck',
      '--user-data-dir=' + dir,
    ],
    env,
  })
  const page = await app.firstWindow()
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  await setIdleSeconds(app, 0)
  await paintHiddenWindow(app, page)
  return { app, page }
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const boot = (page) => page.evaluate(() => window.deck.boot())
async function deckPage(app, deck) {
  let found
  await until(async () => {
    for (const page of app.windows()) {
      if (
        page.isClosed() ||
        !(await page
          .locator('.app')
          .count()
          .catch(() => 0))
      )
        continue
      if ((await boot(page)).state.active === deck.id) {
        found = page
        return true
      }
    }
  }, 'Missing deck ' + deck.title)
  return found
}
async function another(page, deck, opened = false) {
  await page.locator('.deck-select').click()
  await button(page, deck.title + (opened ? ' を前面に表示' : ' を別ウィンドウで開く')).click()
}
// Playwright page.close() destroys the WebContents directly, skipping the
// BrowserWindow close event where the app saves the last normal bounds.
const closeBy = (w, label) =>
  Promise.all([
    w.waitForEvent('close'),
    button(w, label)
      .click()
      .catch((error) => {
        // As in closePanel, only the intended window closing during the click
        // can win the race with Playwright's click acknowledgement.
        if (!w.isClosed() || !error.message.includes('Target page, context or browser has been closed'))
          throw error
      }),
  ])
const minimize = (w) => closeBy(w, 'このデッキを最小化（トレイに隠す）')
const all = (w) => closeBy(w, 'すべてのデッキをトレイに隠す')
const closePanel = (w) => closeBy(w, '閉じる')
// Keep exact saved coordinates clear of the macOS menu bar.
const top = process.platform === 'darwin' ? 48 : 0
const boundsA = { x: 18, y: top + 12, width: 822, height: 592 }
const boundsB = { x: 54, y: top + 39, width: 794, height: 570 }
const setBounds = async (app, page, box) =>
  (await app.browserWindow(page)).evaluate((win, box) => {
    if (win.isMaximized()) win.unmaximize()
    win.setBounds(box)
  }, box)
const position = async (app, page) => (await app.browserWindow(page)).evaluate((win) => win.getBounds())
// Read the page's own pixels between the toolbar controls. Every deck shares a renderer.
async function clearTitle(app, ...pages) {
  if (process.platform !== 'win32') return
  for (const page of pages) {
    const win = await app.browserWindow(page)
    await until(
      () =>
        win.evaluate(async (win) => {
          try {
            const gap = await win.webContents.capturePage({ x: 180, y: 2, width: 4, height: 4 })
            return gap.toBitmap()[3] === 0
          } catch (error) {
            if (error.message !== 'UnknownVizError') throw error
            return false
          }
        }),
      'The title bar should stay transparent in every deck',
    )
  }
}
const snapshot = () => readFile(path.join(dir, 'window.json'), 'utf8').then(JSON.parse)
{
  const { app, page } = await launch()
  try {
    await setBounds(app, page, boundsA)
    await another(page, second)
    const work = await deckPage(app, second)
    await setBounds(app, work, boundsB)
    const win = await app.browserWindow(page)
    await win.evaluate((win) => win.showInactive())
    const f11 = (type, modifiers = []) =>
      win.evaluate(
        (win, { type, modifiers }) => {
          win.webContents.focus()
          win.webContents.sendInputEvent({ type, keyCode: 'F11', modifiers })
        },
        { type, modifiers },
      )
    const enterFullscreen = button(page, '全画面表示')
    const exitFullscreen = button(page.locator('.window-buttons'), '全画面表示を終了')
    assert.ok(await page.locator('.drawer-brand').evaluate((header) => header.scrollWidth <= header.clientWidth))
    await button(page, '操作バーを自動で隠す').click()
    await page.mouse.move(400, 300)
    const toolbar = page.locator('.topbar')
    await toolbar.waitFor({ state: 'hidden' })
    await enterFullscreen.click()
    await exitFullscreen.waitFor()
    const pin = button(page, '全画面表示中は常に表示')
    await pin.waitFor()
    assert.ok(await pin.isDisabled())
    assert.equal(await pin.getAttribute('aria-pressed'), 'true')
    assert.equal((await boot(page)).state.prefs.pinToolbar, false)
    assert.equal((await boot(page)).fullscreen, true)
    assert.equal((await boot(work)).fullscreen, false)
    if (process.platform === 'win32') {
      const coveredDisplay = await app.evaluate(
        ({ BrowserWindow, screen }, id) => {
          const bounds = BrowserWindow.fromId(id).getBounds()
          return screen.getDisplayMatching(bounds).bounds
        },
        await win.evaluate((win) => win.id),
      )
      assert.deepEqual(await position(app, page), coveredDisplay)
    }
    await f11('keyDown')
    await enterFullscreen.waitFor()
    await f11('keyDown', ['isAutoRepeat'])
    await f11('keyUp')
    assert.equal((await boot(page)).fullscreen, false)
    await toolbar.waitFor({ state: 'hidden' })
    await page.keyboard.press('F10')
    await button(page, '操作バーを常に表示').click()
    assert.deepEqual(await position(app, page), boundsA)
    assert.equal((await boot(page)).state.decks[0].pinSidebar, true)
    await button(toolbar, '最大化').click()
    await page.waitForSelector('.app.maximized')
    const maximizedBounds = await position(app, page)
    await f11('keyDown')
    await f11('keyUp')
    await exitFullscreen.waitFor()
    await exitFullscreen.click()
    await enterFullscreen.waitFor()
    assert.ok((await boot(page)).maximized)
    assert.deepEqual(await position(app, page), maximizedBounds)
    await button(toolbar, '元に戻す').click()
    await page.waitForSelector('.app:not(.maximized)')
    await enterFullscreen.click()
    await button(page.locator('.drawer-brand'), '全画面表示を終了').click()
    await button(toolbar, '最大化').waitFor()
    await enterFullscreen.click()
    await exitFullscreen.waitFor()
    await toolbar.locator('.searchbox input').dblclick()
    assert.equal((await boot(page)).fullscreen, true)
    await toolbar.dblclick({ position: { x: 100, y: 18 } })
    await button(toolbar, '最大化').waitFor()
    assert.deepEqual(await position(app, page), boundsA)
    await win.evaluate((win) => win.hide())
    console.log('Fullscreen button and F11 restored normal and maximized deck bounds')
    await another(page, second, true)
    await work.locator('.deck-select').click()
    await button(work, first.title).click()
    assert.equal((await boot(work)).state.active, second.id)
    assert.equal(app.windows().length, 2)
    const apply = (page, id, patch) =>
      page.evaluate(([id, patch]) => window.deck.change(id, { type: 'window', patch }), [id, patch])
    assert.deepEqual(
      await Promise.all([
        apply(page, first.id, { alwaysOnTop: true }),
        apply(work, second.id, { narrowSidebar: true, pinSidebar: false }),
      ]),
      [true, true],
    )
    await work.mouse.move(560, 340)
    await page.mouse.move(560, 340)
    await work.waitForSelector('#navigation.narrow')
    await page.waitForSelector('#navigation:not(.narrow)')
    const topButton = button(page, '常に手前に表示')
    const toggleTop = async () => {
      if (!(await topButton.isVisible())) await page.locator('.deck-select').click()
      await topButton.click()
    }
    await page.locator('.deck-select').click()
    assert.equal(await topButton.getAttribute('aria-pressed'), 'true')
    const pinned = async (page) => (await app.browserWindow(page)).evaluate((win) => win.isAlwaysOnTop())
    await until(
      async () => (await pinned(page)) && !(await pinned(work)),
      'Only the first deck should stay on top',
    )
    await button(page, '設定').click()
    const settings = await panelWindow(app, 'settings')
    await work.locator('#navigation').hover()
    await button(work, '設定').click()
    await until(
      async () => (await boot(settings)).state.active === second.id,
      'Settings did not follow its caller',
    )
    assert.ok(await pinned(settings))
    assert.equal(app.windows().length, 3)
    assert.equal(await settings.getByRole('switch', { name: '常に手前に表示' }).count(), 0)
    assert.equal(await apply(settings, second.id, { alwaysOnTop: true }), false)
    await button(settings, 'デッキの管理').click()
    const highlighted = () => settings.locator('.deck-target.on .switch-deck').getAttribute('aria-label')
    const focusDeck = async (p) =>
      (await app.browserWindow(p)).evaluate((w) => {
        w.emit('focus')
      })
    await focusDeck(work)
    await until(async () => (await highlighted()) === first.title, 'The topmost deck lost its highlight')
    await toggleTop()
    await until(async () => !(await pinned(page)) && !(await pinned(work)), 'Always on top was not cleared')
    await focusDeck(page)
    await until(async () => (await highlighted()) === first.title, 'Highlight did not follow focus')
    await focusDeck(work)
    await until(async () => (await highlighted()) === second.title, 'Highlight did not move back')
    assert.equal((await boot(settings)).state.active, second.id)
    await toggleTop()
    await button(settings, '全般').click()
    console.log('Live deck highlight follows focus and topmost windows without retargeting settings')
    await page.keyboard.press('Control+n')
    const draft = await panelWindow(app, 'compose')
    await draft.locator('textarea').fill('残す下書き')
    const windowId = async (p) => (await app.browserWindow(p)).evaluate((win) => win.id)
    const parentId = async (p) => (await app.browserWindow(p)).evaluate((win) => win.getParentWindow()?.id)
    assert.equal(await parentId(draft), await windowId(page))
    await work.keyboard.press('Control+n')
    await until(() => app.windows().length === 5, 'Missing second composer')
    const otherDraft = app.windows().find((p) => ![page, work, settings, draft].includes(p))
    await otherDraft.locator('textarea').fill('仕事の下書き')
    assert.equal(await parentId(otherDraft), await windowId(work))
    assert.equal(await draft.locator('textarea').inputValue(), '残す下書き')
    await closePanel(otherDraft)
    await Promise.all(
      [page, work].map(async (target, i) => {
        await target.locator('.searchbox input').fill('検索' + i)
        await button(target, '検索ウィンドウと保存済み検索').click()
      }),
    )
    await until(
      async () =>
        (await Promise.all(app.windows().map((p) => p.locator('.search-form').count()))).filter(Boolean).length ===
        2,
      'Expected two independent searches',
    )
    const searches = app.windows().filter((p) => p !== settings && p !== draft && p !== work && p !== page)
    assert.deepEqual(
      (await Promise.all(searches.map((p) => p.locator('.search-form input').inputValue()))).sort(),
      ['検索0', '検索1'],
    )
    await Promise.all(
      searches.map(async (search) => {
        const workSearch = (await search.locator('.search-form input').inputValue()) === '検索1'
        assert.equal(await parentId(search), await windowId(workSearch ? work : page))
        await search.locator('.search-form button').click()
        await Promise.all([search.waitForEvent('close'), button(search, 'タイルに追加').click()])
      }),
    )
    const updated = (await boot(page)).state
    assert.deepEqual(
      updated.decks.map((d) => new URL(d.columns.at(-1).url).searchParams.get('q')),
      ['検索0', '検索1'],
    )
    assert.equal(updated.searches.length, 2)
    assert.deepEqual(
      updated.decks.map((d) => [!!d.alwaysOnTop, d.pinSidebar, !!d.narrowSidebar]),
      [
        [true, true, false],
        [false, false, true],
      ],
    )
    await minimize(page)
    assert.equal(await draft.locator('textarea').inputValue(), '残す下書き')
    assert.equal(await parentId(draft), undefined)
    assert.ok(!settings.isClosed())
    assert.equal((await boot(work)).state.decks.length, 2)
    await work.locator('#navigation').hover()
    await another(work, first)
    const recreated = await deckPage(app, first)
    assert.deepEqual(await position(app, recreated), boundsA)
    assert.equal(await recreated.locator('.column').count(), 5)
    assert.ok(await pinned(recreated))
    assert.equal(await parentId(draft), await windowId(recreated))
    await closePanel(draft)
    await closePanel(settings)
    await work.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
    await work.waitForSelector('.app.maximized')
    console.log(
      'Independent deck windows, concurrent column additions, unique settings and a surviving draft passed',
    )
  } finally {
    await app.close()
  }
}
const saved = await snapshot()
assert.deepEqual(new Set(saved.open), new Set([first.id, second.id]))
const displayB = saved.positions[second.id].display
assert.ok(Number.isInteger(displayB.id))
assert.deepEqual(saved.positions[second.id], { ...boundsB, maximized: true, display: displayB })
{
  const { app } = await launch()
  try {
    const daily = await deckPage(app, first)
    const work = await deckPage(app, second)
    await work.waitForSelector('#navigation.narrow')
    await work.waitForSelector('.app.maximized')
    await work.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
    await work.waitForSelector('.app:not(.maximized)')
    assert.deepEqual(await position(app, work), boundsB)
    assert.deepEqual(await position(app, daily), boundsA)
    await clearTitle(app, daily, work)
    await minimize(work)
    assert.deepEqual((await boot(daily)).open, [first.id])
    const remaining = await snapshot()
    assert.deepEqual(remaining.open, [first.id])
    assert.deepEqual(remaining.positions[second.id], { ...boundsB, maximized: false, display: displayB })
    console.log(
      'Closing one deck, preserving its definition and restoring both normal and maximized bounds passed',
    )

    // A local protocol fixture exercises real session.webRequest without a login.
    const profile = { id: id(), handle: 'sample', name: 'Sample', badge: 'S', color: '#3388cc' }
    const online = register(initialState(), profile)
    const column = (term) => makeColumn(profile, 'url', defaults, queryUrl(term, true))
    online.prefs = { ...online.prefs, pinToolbar: true }
    const left = online.decks[0]
    left.pinSidebar = true
    left.columns = [column('one')]
    const inbox = makeColumn(profile, 'notifications', { ...defaults, refreshSeconds: 300 })
    const right = { ...left, id: id(), title: '共有', columns: [column('two'), inbox] }
    online.decks.push(right)
    await app.evaluate(({ session }, id) => {
      const ses = session.fromPartition('persist:deck-' + id)
      ses.protocol.handle('https', (req) => {
        const url = new URL(req.url)
        if (url.origin !== 'https://x.com') return new Response('', { status: 403 })
        if (url.pathname.endsWith('/SearchTimeline')) {
          const remaining = url.searchParams.get('remaining')
          return new Response('ok', {
            headers:
              remaining === null
                ? {}
                : {
                    'X-Rate-Limit-Limit': '50',
                    'X-Rate-Limit-Remaining': remaining,
                    'X-Rate-Limit-Reset': String(Math.ceil(Date.now() / 1000) + 120),
                  },
          })
        }
        return new Response(
          '<!DOCTYPE html><header role="banner"><a href="/notifications" data-testid="AppTabBar_Notifications_Link"><span></span></a></header><main style="height:2300px"><article data-testid="tweet">Fixture</article></main>',
          { headers: { 'Content-Type': 'text/html' } },
        )
      })
    }, profile.id)
    assert.ok(await daily.evaluate((s) => window.deck.capabilities.test.seed(s), online))
    await daily.reload()
    await daily.locator('#web-' + left.columns[0].id).waitFor()
    await another(daily, right)
    const other = await deckPage(app, right)
    const bar = (page) => page.locator('.column > .reload-progress').first()
    const ready = async (page) =>
      bar(page)
        .getAttribute('data-paused')
        .then((v) => v === 'false')
    const max = async (page) => Number(await bar(page).getAttribute('max'))
    const guest = async (deck, code) =>
      app.evaluate(
        ({ webContents }, [url, code]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          return wc?.executeJavaScript(code)
        },
        [deck.columns[0].url, code],
      )
    await until(async () => (await ready(daily)) && (await ready(other)), 'Timelines did not start')
    await guest(left, 'localStorage.setItem("marker","shared")')
    await until(
      async () => (await guest(right, 'localStorage.getItem("marker")')) === 'shared',
      'Storage was not shared across deck windows',
    )
    const inboxId = () =>
      app.evaluate(
        ({ webContents }, url) => webContents.getAllWebContents().find((w) => w.getURL() === url)?.id,
        inbox.url,
      )
    await until(inboxId, 'Notification column did not open')
    const old = await inboxId()
    await guest(left, 'document.querySelector("header span").textContent="3"')
    await until(
      async () => app.evaluate(({ webContents }, id) => !webContents.fromId(id), old),
      'An unread increase in the other deck did not refresh notifications',
    )
    assert.ok(await inboxId())
    const read = (deck, params = '') =>
      guest(
        deck,
        'fetch("/i/api/graphql/fixture/SearchTimeline' + params + '").then(r=>r.text()).catch(()=>"paused")',
      )
    const meter = (page) => page.locator('.rate-bars progress[aria-label="検索"]')
    assert.equal(await daily.locator('.rate-bars').count(), 0)
    assert.equal(await read(left, '?remaining=26'), 'ok')
    await until(
      async () =>
        (await meter(daily).getAttribute('value')) === '26' && (await meter(other).getAttribute('max')) === '50',
      'No shared search usage in sidebar',
    )
    const resetCountdown = (page) => page.getByRole('progressbar', { name: '検索のリセットまで' })
    const countdown = resetCountdown(daily)
    const startSeconds = Number(await countdown.getAttribute('aria-valuenow'))
    const usageBounds = await meter(daily).boundingBox()
    const markerPosition = () =>
      countdown.evaluate((marker) => {
        const track = marker.parentElement.querySelector('progress,[role=meter]').getBoundingClientRect()
        const center = (element) => {
          const tick = element.getBoundingClientRect()
          return {
            shadow: getComputedStyle(element).boxShadow,
            x: tick.left + tick.width / 2 - track.left,
            y: tick.top + tick.height / 2 - track.top,
          }
        }
        const auto = marker.parentElement.querySelector('.auto-marker')
        return {
          ...center(marker),
          auto: auto && center(auto),
          width: track.width,
          height: track.height,
          fraction: parseFloat(marker.style.getPropertyValue('--time-left')),
          reserved: parseFloat(getComputedStyle(marker).getPropertyValue('--reserved')) / 100,
          seconds: Number(marker.getAttribute('aria-valuenow')),
          duration: Number(marker.getAttribute('aria-valuemax')),
        }
      })
    const barMarker = await markerPosition()
    const checkTimeScale = (sample, reserved, circular = false) => {
      assert.equal(sample.reserved, reserved)
      const { width, height, fraction } = sample
      assert.ok(fraction >= 0 && fraction <= 1)
      assert.ok(Math.abs(sample.seconds - sample.duration * fraction) < 1)
      const checkPosition = ({ x, y, shadow }, position) => {
        assert.equal(shadow, 'none')
        if (!circular) {
          assert.ok(Math.abs(x - position * width) < 0.1)
          assert.ok(Math.abs(y - height / 2) < 0.1)
          return
        }
        const angle = 2 * Math.PI * position
        const radius = Math.hypot(x - width / 2, y - height / 2)
        assert.ok(radius <= width / 2 && radius >= width / 2 - 4)
        assert.ok(Math.abs(x - width / 2 - radius * Math.sin(angle)) < 0.1)
        assert.ok(Math.abs(y - height / 2 + radius * Math.cos(angle)) < 0.1)
      }
      checkPosition(sample, fraction)
      if (reserved > 0 && reserved < 1) checkPosition(sample.auto, reserved + (1 - reserved) * fraction)
      else assert.equal(sample.auto, null)
    }
    checkTimeScale(barMarker, 0.5)
    assert.ok(startSeconds > 0)
    const timeText = daily.locator('.rate-row .reset-time')
    const countText = daily.locator('.rate-values span').first()
    await daily.mouse.move(580, 340)
    assert.ok(await timeText.isHidden())
    assert.ok(await countText.isHidden())
    await meter(daily).hover()
    await timeText.waitFor()
    assert.ok(await countText.isVisible())
    assert.equal(await countText.innerText(), '1 / 25')
    assert.match(await meter(daily).getAttribute('aria-valuetext'), /自動更新 1 \/ 25.*手動用 25.*全体 26 \/ 50/)
    assert.match(await timeText.innerText(), /^\d+:\d\d$/)
    assert.deepEqual(await meter(daily).boundingBox(), usageBounds)
    await daily.mouse.move(580, 340)
    await timeText.waitFor({ state: 'hidden' })
    assert.ok(await countText.isHidden())
    await until(
      async () =>
        (await markerPosition()).x < barMarker.x &&
        Number(await countdown.getAttribute('aria-valuenow')) < startSeconds,
      'The reset marker did not advance independently of new X requests',
    )
    assert.equal(await other.locator('.rate-bars progress').count(), 1)
    const compact = (narrowSidebar) =>
      daily.evaluate(
        ([deck, narrowSidebar]) => window.deck.change(deck, { type: 'window', patch: { narrowSidebar } }),
        [left.id, narrowSidebar],
      )
    await daily.mouse.move(580, 340)
    await compact(true)
    const ring = daily.getByRole('meter', { name: '検索' })
    await ring.waitFor()
    assert.equal(await ring.getAttribute('aria-valuenow'), '26')
    assert.equal(await ring.getAttribute('aria-valuemax'), '50')
    const pointer = await markerPosition()
    checkTimeScale(pointer, 0.5, true)
    assert.ok(pointer.fraction < barMarker.fraction && pointer.duration === barMarker.duration)
    assert.ok(
      await ring.evaluate(
        (el) =>
          ['50%', '52%'].every((p) => getComputedStyle(el).backgroundImage.includes(p)) &&
          el.offsetWidth === el.offsetHeight,
      ),
    )
    const checkRefreshSettings = async () => {
      const settings = await panelWindow(app, 'settings')
      const heading = settings.getByRole('heading', { name: 'タイムラインの自動更新' })
      await heading.waitFor()
      await until(
        () =>
          heading.evaluate((element) => {
            const { top, bottom } = element.getBoundingClientRect()
            const body = element.parentElement.getBoundingClientRect()
            return element.matches(':focus') && top >= body.top && bottom <= body.bottom
          }),
        'Refresh settings did not open at the section heading',
      )
      for (const field of ['idle-minutes', 'rate-reserve']) {
        assert.ok(await settings.locator('#' + field).isVisible())
      }
      return settings
    }
    const bounds = await ring.boundingBox()
    await daily.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    const opened = await checkRefreshSettings()
    await button(opened, 'タイルの既定値').click()
    await opened.locator('#refresh-seconds').waitFor()
    await daily.mouse.move(580, 340)
    const accountIcon = daily.locator('.drawer-account .badge')
    const beforeHover = await accountIcon.boundingBox()
    await accountIcon.hover()
    assert.equal(await meter(daily).getAttribute('value'), '26')
    assert.deepEqual(await accountIcon.boundingBox(), beforeHover)
    await compact(false)
    await until(
      async () => (await max(daily)) > 200 && (await max(other)) > 200,
      'Did not combine both decks in the rate budget',
    )
    await meter(daily).click()
    const general = await checkRefreshSettings()
    assert.equal(general, opened)
    const reserve = general.locator('#rate-reserve')
    assert.equal(await reserve.inputValue(), '50')
    await setNumber(reserve, 0)
    await until(
      async () => (await max(daily)) === 60 && (await max(other)) === 60,
      'Reducing the reserve did not restore both intervals',
    )
    checkTimeScale(await markerPosition(), 0)
    assert.match(await meter(daily).getAttribute('aria-valuetext'), /自動更新 26 \/ 50/)
    await setNumber(reserve, 100)
    await until(
      async () => (await bar(daily).getAttribute('title')).includes('100%') && !(await ready(other)),
      'Reserving the whole budget did not pause both decks',
    )
    checkTimeScale(await markerPosition(), 1)
    assert.match(await meter(daily).getAttribute('aria-valuetext'), /自動更新 0 \/ 0/)
    await setNumber(reserve, 50)
    await until(
      async () => (await max(daily)) > 180 && (await max(other)) > 180 && (await ready(other)),
      'Changing the reserve discarded the shared budget',
    )
    checkTimeScale(await markerPosition(), 0.5)
    await closePanel(general)
    const win = await app.browserWindow(daily)
    await win.evaluate((w) => {
      w.emit('minimize')
    })
    assert.equal(await read(left), 'paused')
    assert.equal(await read(right), 'ok')
    await until(
      async () => (await max(other)) <= 121 && (await ready(other)),
      'Minimized window consumed the shared budget',
    )
    await win.evaluate((w) => {
      w.emit('restore')
    })
    await until(async () => (await max(other)) > 180 && (await ready(daily)), 'No shared pacing on restoration')
    assert.equal(await read(right, '?remaining=0'), 'ok')
    await until(async () => (await meter(daily).getAttribute('value')) === '0', 'Exhausted bucket disappeared')
    assert.match(await meter(daily).getAttribute('aria-valuetext'), /自動更新 0 \/ 25/)
    const waitingForReset = async (page) => {
      const reset = Number(await resetCountdown(page).getAttribute('aria-valuenow'))
      const time = /(\d+):([0-5]\d)$/.exec(await bar(page).getAttribute('title'))
      return time && !(await ready(page)) && Math.abs(Number(time[1]) * 60 + Number(time[2]) - reset) <= 2
    }
    await until(() => waitingForReset(daily), 'Limit did not propagate')
    await minimize(other)
    await another(daily, right)
    const reopened = await deckPage(app, right)
    assert.equal(await meter(reopened).getAttribute('value'), '0')
    await until(() => waitingForReset(reopened), 'Reopening discarded the rate limit')
    assert.equal(await guest(right, 'localStorage.getItem("marker")'), 'shared')
    console.log(
      'One shared login session and rate budget survived window recreation. Minimizing affected only the sender.',
    )
  } finally {
    await app.close()
  }
}

{
  const group = initialState()
  const a = group.decks[0]
  a.title = '日常'
  group.prefs = { ...group.prefs, pinToolbar: true }
  const b = { ...initialState().decks[0], title: '仕事' }
  b.columns[0].width = 350
  const c = { ...initialState().decks[0], title: '予備' }
  group.decks.push(b, c)
  for (const deck of group.decks) deck.pinSidebar = false
  await writeFile(file, JSON.stringify(group))
  const { app, page } = await launch(true)
  try {
    // Inspect and invoke real Electron menu items, without OS-level mouse automation.
    await app.evaluate(({ Tray }) => {
      if (process.platform === 'win32') return
      const install = Tray.prototype.setContextMenu
      Tray.prototype.setContextMenu = function (menu) {
        globalThis.deckTray = this
        globalThis.trayMenu = menu
        return install.call(this, menu)
      }
    })
    const clickTray = (label) =>
      app.evaluate((_, label) => {
        if (process.platform === 'win32') globalThis.deckTray.emit('right-click')
        // macOS opens an installed menu on mouse-down instead of emitting a double click.
        if (!label && process.platform === 'darwin') globalThis.trayMenu.items[0].click()
        else if (!label) globalThis.deckTray.emit('double-click')
        else globalThis.trayMenu.items.find((i) => i.label === label).click()
      }, label)
    const select = async (w, d) => {
      if (await w.locator('.drawer-edge').count()) await w.locator('.drawer-edge').hover()
      await w.locator('.deck-select').click()
      await button(w, d.title).click()
      await until(async () => (await boot(w)).state.active === d.id, 'Deck switch did not complete')
      await w.waitForFunction((title) => document.title.startsWith(title + ' ·'), d.title)
      await w.locator('.drawer-edge').waitFor()
    }
    await page.locator('.drawer-edge').hover()
    await button(page, '設定').click()
    const setup = await panelWindow(app, 'settings')
    await button(setup, 'デッキの管理').click()
    const target = setup.locator('.deck-target').filter({ hasText: '仕事' })
    const background = () => target.evaluate((el) => getComputedStyle(el).backgroundColor)
    const normal = await background()
    await target.locator('b').hover()
    const highlighted = await background()
    assert.notEqual(highlighted, normal)
    await button(setup, '仕事 を別ウィンドウで開く').hover()
    assert.equal(await background(), highlighted)
    await button(setup, '仕事 の名前を変更').click()
    await setup.getByPlaceholder('デッキ名').fill('業務')
    await button(setup, '保存').click()
    await button(setup, '業務 の名前を変更').click()
    await setup.getByPlaceholder('デッキ名').fill(b.title)
    await button(setup, '保存').click()
    await button(setup, '仕事 を上へ移動').click()
    await until(async () => (await boot(page)).state.decks[0].id === b.id, 'Deck order not updated')
    assert.equal((await boot(page)).state.active, a.id)
    if (process.platform === 'win32') await testTrayClick(app)
    assert.deepEqual(await app.evaluate(() => globalThis.trayMenu.items.map((i) => i.label).slice(2, 5)), [
      '仕事',
      '日常',
      '予備',
    ])
    await closePanel(setup)
    const min = async (w) => (await app.browserWindow(w)).evaluate((win) => win.getMinimumSize()[0])
    const compact = { x: 35, y: top + 20, width: 274, height: 580 }
    assert.equal(await min(page), compact.width)
    await setBounds(app, page, compact)
    await page.waitForFunction(() => innerWidth === 274)
    assert.deepEqual(await position(app, page), compact)
    assert.equal(
      await page
        .locator('.column')
        .first()
        .evaluate((el) => el.offsetWidth),
      262,
    )
    assert.ok(
      await page
        .locator('.topbar button')
        .evaluateAll((items) => items.every((item) => item.getBoundingClientRect().right <= innerWidth)),
    )
    await select(page, b)
    assert.equal(await min(page), 362)
    assert.deepEqual(await position(app, page), { ...compact, width: 362 })
    const workSize = { ...compact, x: 50, y: top + 28, width: 640, height: 590 }
    await setBounds(app, page, workSize)
    await select(page, a)
    assert.deepEqual(await position(app, page), { ...compact, x: workSize.x, y: workSize.y })
    await setBounds(app, page, compact)
    await select(page, b)
    assert.deepEqual(await position(app, page), { ...workSize, x: compact.x, y: compact.y })
    await button(page, '最大化').click()
    await page.waitForSelector('.app.maximized')
    await select(page, a)
    await page.waitForSelector('.app:not(.maximized)')
    assert.deepEqual(await position(app, page), compact)
    await select(page, b)
    await page.waitForSelector('.app.maximized')
    await button(page, '元に戻す').click()
    await page.waitForSelector('.app:not(.maximized)')
    assert.deepEqual(await position(app, page), { ...workSize, x: compact.x, y: compact.y })
    console.log('Deck switching kept the current position and restored each size, minimum and maximized state')
    await clickTray(a.title)
    const daily = await deckPage(app, a)
    await clickTray(c.title)
    const spare = await deckPage(app, c)
    await minimize(spare)
    assert.deepEqual(new Set((await boot(page)).open), new Set([a.id, b.id]))
    const native = await app.browserWindow(daily)
    await native.evaluate((win) => {
      win.showInactive()
      win.minimize()
    })
    await until(() => daily.isClosed(), 'Native minimize left the deck window open')
    assert.deepEqual((await boot(page)).open, [b.id])
    await clickTray()
    const latest = await deckPage(app, a)
    assert.deepEqual(new Set((await boot(page)).open), new Set([a.id, b.id]))
    await clickTray()
    assert.deepEqual(new Set((await boot(page)).open), new Set([a.id, b.id]))
    await Promise.all([latest.waitForEvent('close'), all(page)])
    assert.deepEqual(new Set((await snapshot()).open), new Set([a.id, b.id]))
    await clickTray('設定')
    const settings = await panelWindow(app, 'settings')
    assert.deepEqual((await boot(settings)).open, [])
    await closePanel(settings)
    await clickTray()
    let restored = await deckPage(app, b)
    let other = await deckPage(app, a)
    assert.deepEqual(new Set((await boot(other)).open), new Set([a.id, b.id]))
    if (process.platform === 'darwin') {
      await Promise.all([restored.waitForEvent('close'), other.waitForEvent('close'), all(other)])
      await clickTray('設定')
      const dockSettings = await panelWindow(app, 'settings')
      assert.deepEqual((await boot(dockSettings)).open, [])
      // Exercise the packaged event handler, not a physical Dock click. Even
      // if a utility window is visible, restore the closed deck group itself.
      await (await app.browserWindow(dockSettings)).evaluate((win) => win.show())
      await app.evaluate(({ app }) => app.emit('activate', {}, true))
      restored = await deckPage(app, b)
      other = await deckPage(app, a)
      assert.deepEqual(new Set((await boot(other)).open), new Set([a.id, b.id]))
      await closePanel(dockSettings)
      await app.evaluate(({ app }) => app.emit('activate', {}, false))
      assert.deepEqual(new Set((await boot(other)).open), new Set([a.id, b.id]))
      console.log('macOS activate restored exactly the group, without the individually parked deck')
    }
    await minimize(restored)
    await all(other)
    await clickTray()
    const last = await deckPage(app, a)
    assert.deepEqual((await boot(last)).open, [a.id])
    await minimize(last)
    await clickTray(b.title)
    const single = await deckPage(app, b)
    assert.deepEqual((await boot(single)).open, [b.id])
    console.log(
      'Tray residency, native menu order, settings without decks, individual and exact group restore passed',
    )
    for (const tile of b.columns) {
      await closingWindow(
        single,
        single.evaluate(
          ({ deck, id }) => {
            void window.deck.change(deck, { type: 'remove-column', id })
          },
          { deck: b.id, id: tile.id },
        ),
      )
    }
    await until(() => single.isClosed(), 'Removing the last tile reused the only open window')
    await clickTray()
    const survivor = await deckPage(app, a)
    assert.ok(!(await boot(survivor)).state.decks.some((deck) => deck.id === b.id))
    await testClosedColumns(app, survivor, clickTray)
  } finally {
    await app.close()
  }
}

async function testClosedColumns(app, page, restore) {
  const profile = { id: id(), handle: 'paused', name: 'Test', badge: 'T', color: '#3388cc' }
  const online = register(initialState(), profile)
  online.prefs = { ...online.prefs, pinToolbar: true }
  const deck = online.decks[0]
  deck.title = '保留テスト'
  const column = (name, refreshSeconds) =>
    makeColumn(profile, 'url', { ...defaults, refreshSeconds }, queryUrl(name, true))
  const long = makeColumn(profile, 'lists', { ...defaults, refreshSeconds: 120 }, 'https://x.com/i/lists/392818'),
    short = column('expire', 5),
    manual = column('manual', 0)
  const inbox = makeColumn(profile, 'notifications', { ...defaults, refreshSeconds: 120 })
  deck.columns = [long, short, manual, inbox]
  // Stack the tiles in pairs to fit the window. An off-screen tile waits to be shown.
  await setBounds(app, page, boundsA)
  long.stack = short.stack = long.id
  manual.stack = inbox.stack = manual.id
  await app.evaluate(({ session }, id) => {
    const ses = session.fromPartition('persist:deck-' + id)
    ses.protocol.handle('https', (req) => {
      const url = new URL(req.url)
      if (url.pathname.endsWith('/ListLatestTweetsTimeline')) return new Response('ok')
      return new Response(
        '<!doctype html><meta charset="utf-8"><div data-testid="TopNavBar"><div role="heading">通勤情報</div></div>' +
          '<main style="height:3200px"><article data-testid="tweet"><h2>Unrelated post</h2></article></main>',
        { headers: { 'Content-Type': 'text/html' } },
      )
    })
  }, profile.id)
  assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), online))
  await page.reload()
  const identify = () =>
    app.evaluate(
      ({ webContents }, urls) =>
        urls.map(
          (url) => webContents.getAllWebContents().find((w) => w.getURL() === url && !w.isLoading())?.id || 0,
        ),
      deck.columns.map((c) => c.url),
    )
  const mounted = async () => {
    await until(async () => (await identify()).every(Boolean), 'The four timelines did not load')
    return identify()
  }
  const guest = (id, script) =>
    app.evaluate(
      ({ webContents }, [id, script]) => webContents.fromId(id)?.executeJavaScript(script),
      [id, script],
    )
  const poll = 'fetch("/i/api/graphql/fixture/ListLatestTweetsTimeline").then(r=>r.text()).catch(()=>"paused")'
  const [keep, expire, off, notify] = await mounted()
  const listTitle = (p) => p.locator('.col-title').first().textContent()
  await until(async () => (await listTitle(page)) === '通勤情報', 'Compact list heading missing')
  // Scrolling a list can unmount its title before the user closes the window.
  await guest(keep, 'document.querySelector("[data-testid=TopNavBar]").remove()')
  const muted = () => app.evaluate(({ webContents }, id) => webContents.fromId(id)?.isAudioMuted(), keep)
  const originalMute = await muted()
  await guest(keep, 'window.marker=123;scrollTo(0,420)')
  await guest(expire, 'scrollTo(0,410)')
  await until(async () => await guest(keep, 'scrollY===420'), 'Initial scroll position was not set')
  await all(page)
  await until(
    async () => (await identify()).join() === [keep, expire, 0, 0].join(),
    'Manual and notification views must close immediately',
  )
  assert.equal(await muted(), true)
  assert.equal(await guest(keep, poll), 'paused')
  await until(async () => !(await identify())[1], 'The paused five-second column did not expire', 14000)
  assert.deepEqual(await identify(), [keep, 0, 0, 0])
  await restore()
  const back = await deckPage(app, deck)
  const ids = await mounted()
  assert.equal(ids[0], keep)
  await until(async () => (await listTitle(back)) === '通勤情報', 'Restored list lost its name')
  assert.notEqual(ids[1], expire)
  assert.notEqual(ids[2], off)
  assert.notEqual(ids[3], notify)
  await until(async () => (await guest(keep, poll)) === 'ok', 'Parked view did not resume after mounting')
  assert.equal(await muted(), originalMute)
  assert.deepEqual(await guest(keep, '[window.marker,scrollY]'), [123, 420])
  const timer = back.locator('.column > .reload-progress').first()
  await until(async () => Number(await timer.getAttribute('value')) <= 115, 'A reused timer restarted at 120')
  console.log(
    'Closed deck retained the live page and scroll offset, blocked polling, and expired columns independently',
  )
  await back.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
  await back.waitForSelector('.app.maximized')
  await back.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
  await back.waitForSelector('.app:not(.maximized)')
  await minimize(back)
  await restore()
  const again = await deckPage(app, deck)
  assert.equal((await mounted())[0], keep)
  await again.evaluate(() => window.deck.capabilities.desktop.tools('maximize'))
  await again.waitForSelector('.app.maximized')
  // Close during capture, before the new frame can be sent to the shell.
  // In 5.4.4 this tried to read layout.left after clear() dropped the layout.
  const windowId = await (await app.browserWindow(again)).evaluate((w) => w.id)
  await app.evaluate(
    ({ BrowserWindow, webContents, ipcMain }, [windowId, id]) => {
      const win = BrowserWindow.fromId(windowId)
      // Start capture on the same turn as the close-all click. An earlier
      // mouse move to the close button can otherwise cancel a pending refresh.
      win.prependOnceListener('close', () => {
        const wc = webContents.fromId(id)
        const capture = wc.capturePage.bind(wc)
        wc.capturePage = () => {
          globalThis.capturedOnClose = true
          return capture()
        }
        const event = { sender: wc, senderFrame: wc.mainFrame }
        ipcMain.emit('guest', event, 'pointed', '0')
        ipcMain.emit('guest', event, 'incremental', 'capture')
      })
    },
    [windowId, keep],
  )
  await all(again)
  assert.equal(await app.evaluate(() => globalThis.capturedOnClose), true)
  await until(async () => !(await identify())[0], 'Updating column survived at zero')
  console.log('Maximized deck closed cleanly during an active capture after two restores')
}
