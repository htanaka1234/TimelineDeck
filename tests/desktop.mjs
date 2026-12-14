import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import {
  closePanel,
  paintHiddenWindow,
  panelClick,
  panelSwitch,
  panelWindow,
  steadySwitch,
  until,
} from './windows.mjs'
import { showTitleBar } from './titlebar.mjs'

const dir = await mkdtemp(path.resolve('.test-desktop-'))
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/TimelineDeck-win32-x64/TimelineDeck.exe')
  : undefined
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir, '--test-deck']
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
console.log('Profile:', dir)
async function launch() {
  const app = await _electron.launch({ args, env, executablePath, timeout: 25000 })
  const errors = []
  const page = await app.firstWindow({ timeout: 12000 })
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.error('renderer', m.text())
  })
  const current = await app.evaluate(({ app }) => app.getPath('userData'))
  assert.equal(current, dir)
  await page.waitForSelector('.app')
  await paintHiddenWindow(app, page)
  const snap = async (name) => {
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode().catch(() => {}))))
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents
      wc.invalidate()
      await wc.executeJavaScript(
        'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
      )
      return (await wc.capturePage()).toDataURL()
    })
    await writeFile(path.join(dir, name + '.png'), Buffer.from(png.split(',')[1], 'base64'))
  }
  const resize = async (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, bounds) => BrowserWindow.getAllWindows()[0].setContentSize(...bounds),
      [width, height],
    )
  const click = async (name) => page.getByRole('button', { name, exact: true }).first().click()
  const titles = () => page.locator('.col-title').allTextContents()
  return { app, page, snap, resize, click, titles, errors }
}
const { app, page, snap, resize, click, titles, errors } = await launch()
try {
  await resize(1472, 910)
  await page.mouse.move(420, 10)
  await snap('deck')
  const checkActions = async () => {
    const [search, compose, controls] = await page.evaluate(() =>
      ['.searchbox', '.topbar .write', '.window-group'].map((selector) =>
        document.querySelector(selector).getBoundingClientRect().toJSON(),
      ),
    )
    assert.equal(search.top, compose.top)
    assert.ok(compose.left - search.right >= 16 && compose.left - search.right <= 32)
    assert.ok(controls.left - compose.right >= 16)
    return { search, compose }
  }
  const { search: searchBox, compose: composeButton } = await checkActions()
  assert.ok(Math.abs(searchBox.left + searchBox.width / 2 - 1472 / 2) < 1)
  // Read rendered pixels. Hiding the controls alone still leaves an opaque window.
  const barAlpha = () =>
    app.evaluate(
      async ({ BrowserWindow }, composeX) => {
        const win = BrowserWindow.getAllWindows()[0]
        const image = await win.webContents.capturePage({ x: 0, y: 0, width: win.getContentSize()[0], height: 50 })
        const { width, height } = image.getSize()
        const bits = image.toBitmap()
        const sample = (x, y) => bits[4 * (y * width + x) + 3]
        return [
          sample(350, 11),
          sample(composeX, 11),
          sample(Math.floor(width / 2), 11),
          sample(width - 28, 11),
          sample(24, height - 1),
        ]
      },
      Math.round(composeButton.left + 10),
    )
  async function checkGlass() {
    if (process.platform !== 'win32') return
    const [gap, compose, search, controls, column] = await barAlpha()
    assert.equal(gap, 0, 'The space between controls should always be transparent')
    assert.ok(
      [compose, search, controls].every((a) => a > 0 && a < 255),
      `Expected translucent controls, got alpha values ${JSON.stringify({ compose, search, controls })}`,
    )
    assert.equal(column, 255, 'Timeline should remain opaque')
  }
  await checkGlass()
  const boundsWithToolbar = await page.locator('.surface').boundingBox()
  assert.deepEqual(await titles(), ['ホーム', '通知', '#写真部', 'ブックマーク'])
  const columns = page.locator('.column')
  const home = columns.first()
  const edit = async (column) => {
    await showTitleBar(column)
    await column.locator('.head-actions button:last-child').click()
  }
  const toggle = (name, on) => panelSwitch(app, name, on)
  const columnSwitches = ['X のサイドバー', 'ホームの投稿ボックス', 'X のページヘッダー']
  const states = async (labels) => {
    const dialog = (await panelWindow(app)).locator('dialog')
    assert.equal(
      await dialog
        .locator('label')
        .getByText(/^(表示|非表示|Shown|Hidden)$/)
        .count(),
      0,
    )
    return Promise.all(labels.map((name) => dialog.getByRole('switch', { name }).isChecked()))
  }
  await page.mouse.move(400, 300)
  await page.waitForSelector('.app.quiet')
  await snap('quiet')
  assert.deepEqual(await page.locator('.surface').boundingBox(), boundsWithToolbar)
  assert.equal(await page.locator('.topbar').evaluate((el) => el.inert), true)
  assert.equal(
    await page
      .locator('.reveal-tools')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region')),
    process.platform === 'win32' ? 'no-drag' : 'drag',
  )
  assert.equal(await page.evaluate(() => document.elementFromPoint(90, 20)?.className), 'reveal-tools')
  if (process.platform === 'win32') {
    assert.deepEqual(await barAlpha(), [0, 0, 0, 0, 255], 'Only the hidden toolbar should be transparent')
    // Windows must deliver both presses to Chromium, even over hidden controls.
    const { default: koffi } = await import('koffi')
    const hitTest = koffi
      .load('user32.dll')
      .func('intptr_t SendMessageW(void *hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
    const { handle, points } = await app.evaluate(({ BrowserWindow, screen }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { x, y, width } = win.getContentBounds()
      return {
        handle: String(win.getNativeWindowHandle().readBigUInt64LE()),
        points: [30, Math.floor(width / 2), width - 25].map((dx) =>
          screen.dipToScreenPoint({ x: x + dx, y: y + 23 }),
        ),
      }
    })
    for (const { x, y } of points)
      assert.equal(
        Number(hitTest(BigInt(handle), 0x84, 0, (y << 16) | (x & 65535))),
        1,
        'The hidden title bar must be a client area',
      )
  }
  const cards = await columns.evaluateAll((els) =>
    els.map((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      const feed = el.querySelector('.feed')
      return {
        left,
        right,
        top,
        bottom,
        feed: feed.getBoundingClientRect().height,
        opacity: getComputedStyle(el.querySelector('.col-head')).opacity,
        gutter: feed.offsetWidth - feed.clientWidth,
      }
    }),
  )
  for (const [i, card] of cards.entries()) {
    if (i) assert.equal(card.left, cards[i - 1].right)
    assert.equal(card.bottom - card.top, card.feed)
    assert.equal(card.opacity, '0')
    assert.equal(card.gutter, 0)
  }
  const feed = home.locator('.feed')
  const full = await feed.boundingBox()
  const flashed = await home.evaluate(async (el) => {
    const { left, top } = el.getBoundingClientRect()
    const move = (y) =>
      el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: left + 65, clientY: top + y }))
    move(22)
    await new Promise((resolve) => setTimeout(resolve, 225))
    const visible = getComputedStyle(el.querySelector('.col-head')).opacity === '1'
    move(90)
    return visible
  })
  assert.equal(flashed, false)
  await page.waitForTimeout(320)
  assert.equal(await home.locator('.col-head').evaluate((el) => getComputedStyle(el).opacity), '0')
  await showTitleBar(home)
  assert.deepEqual(await feed.boundingBox(), full)
  assert.equal(await home.locator('.demo-page-header').isVisible(), true)
  await snap('title')
  const titleOpacities = () =>
    page.locator('.col-head').evaluateAll((titles) => titles.map((title) => getComputedStyle(title).opacity))
  assert.deepEqual(await titleOpacities(), ['1', '1', '1', '1'])
  const lastTitle = await columns.last().locator('.col-head').boundingBox()
  await page.mouse.move(lastTitle.x + 70, lastTitle.y + 32, { steps: 12 })
  assert.deepEqual(await titleOpacities(), ['1', '1', '1', '1'])
  await page.mouse.move(180, 260)
  await page.waitForSelector('.show-head', { state: 'detached' })
  assert.deepEqual(await titleOpacities(), ['0', '0', '0', '0'])
  await feed.evaluate((el) => (el.scrollTop = 120))
  const ybar = home.locator('.deck-scroll-y')
  await ybar.waitFor()
  assert.deepEqual(await feed.boundingBox(), full)
  const thumb = await ybar.locator('div').boundingBox()
  await page.mouse.move(thumb.x + 2, thumb.y + 6)
  await page.mouse.down()
  await page.mouse.move(thumb.x + 2, thumb.y + 90, { steps: 5 })
  await page.mouse.up()
  assert.ok(await feed.evaluate((el) => el.scrollTop > 120))
  await page.mouse.move(220, 300)
  await feed.evaluate((el) => (el.scrollTop = 0))
  await ybar.waitFor({ state: 'hidden' })
  console.log('Edge-to-edge columns, title overlay and draggable scroll thumb keep the same viewport')
  const left = await home.evaluate((el) => el.getBoundingClientRect().left)
  await page.locator('.drawer-edge').hover()
  await page.waitForSelector('#navigation')
  assert.equal(await home.evaluate((el) => el.getBoundingClientRect().left), left)
  await page.locator('.drawer-brand').hover()
  await snap('preview')
  await page.locator('.deck-select').click()
  await page.locator('.drawer-brand').click({ position: { x: 60, y: 15 } })
  // A blank click moves focus off the deck button. Wait past the hide delay
  // while still inside, then measure from the actual pointer exit.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 420)))
  await page.locator('#navigation').waitFor()
  await page.locator('.drawer-zone').evaluate((zone) => {
    zone.addEventListener(
      'pointerleave',
      () => {
        window.leftSidebar = performance.now()
      },
      { once: true },
    )
  })
  await page.mouse.move(660, 350)
  await page.waitForSelector('#navigation', { state: 'detached' })
  assert.ok(await page.evaluate(() => performance.now() - window.leftSidebar >= 250))
  await page.locator('.drawer-edge').hover()
  await click('サイドバーを固定')
  await page.mouse.move(660, 350)
  assert.ok((await home.evaluate((el) => el.getBoundingClientRect().left)) > left + 160)
  await snap('drawer')
  const railRows = page.locator('.rail-nav [data-column]')
  const navigation = page.locator('#navigation')
  const narrow = page.locator('#navigation.narrow')
  const wideBounds = await home.boundingBox()
  await click('アイコン表示に切り替え')
  await narrow.waitFor()
  const narrowBounds = await home.boundingBox()
  assert.ok(narrowBounds.x > left && narrowBounds.x < left + 60)
  assert.equal(await narrow.innerText(), '')
  assert.equal(
    await narrow.locator('button:not(:has(svg)),kbd,.drawer-brand .icon,.drawer-tools .icon').count(),
    0,
  )
  assert.equal(await railRows.first().getAttribute('aria-label'), 'ホーム')
  const quit = navigation.getByRole('button', { name: 'TimelineDeck を終了', exact: true })
  assert.equal(await quit.count(), 0)
  await snap('narrow')
  const appIcon = navigation.getByRole('img', { name: 'TimelineDeck' })
  assert.ok(await appIcon.evaluate((img) => img.naturalWidth > 0))
  const appBounds = await appIcon.boundingBox()
  const deckIcon = navigation.locator('.deck-select svg').first()
  const iconBounds = await deckIcon.boundingBox()
  assert.ok(iconBounds.y > appBounds.y + appBounds.height)
  assert.equal(iconBounds.x + iconBounds.width / 2, appBounds.x + appBounds.width / 2)
  await railRows.first().hover()
  const widthButton = navigation.getByRole('button', { name: 'ワイド表示に切り替え' })
  await widthButton.waitFor()
  const pin = await navigation.getByRole('button', { name: 'サイドバーを自動的に隠す' }).boundingBox()
  const width = await widthButton.boundingBox()
  assert.equal(pin.y, width.y)
  assert.ok(pin.x + pin.width <= width.x && width.y + width.height <= iconBounds.y)
  assert.deepEqual(await appIcon.boundingBox(), appBounds)
  assert.deepEqual(await deckIcon.boundingBox(), iconBounds)
  const shortcuts = await navigation.getByRole('button', { name: 'ショートカット' }).boundingBox()
  const exit = await quit.boundingBox()
  assert.ok(exit.x >= shortcuts.x + shortcuts.width && exit.y === shortcuts.y)
  assert.equal(await navigation.locator('kbd').count(), 4)
  assert.deepEqual(await home.boundingBox(), narrowBounds)
  await snap('narrow-hover')
  await click('サイドバーを自動的に隠す')
  await page.mouse.move(660, 350)
  await narrow.waitFor()
  assert.deepEqual(await home.boundingBox(), narrowBounds)
  assert.equal(await page.locator('.drawer-edge').count(), 0)
  await page.keyboard.press('F9')
  await widthButton.waitFor()
  assert.equal(
    await navigation.getByRole('button', { name: 'サイドバーを固定' }).getAttribute('aria-pressed'),
    'false',
  )
  await page.keyboard.press('F9')
  await narrow.waitFor()
  await navigation.hover()
  await click('ワイド表示に切り替え')
  await page.mouse.move(660, 350)
  await navigation.waitFor({ state: 'detached' })
  assert.equal((await home.boundingBox()).x, left)
  await page.locator('.drawer-edge').hover()
  await click('アイコン表示に切り替え')
  await page.mouse.move(660, 350)
  await narrow.waitFor()
  assert.deepEqual(await home.boundingBox(), narrowBounds)
  await navigation.hover()
  await click('サイドバーを固定')
  await page.mouse.move(660, 350)
  await narrow.waitFor()
  await navigation.hover()
  await click('ワイド表示に切り替え')
  await page.mouse.move(660, 350)
  assert.equal(await navigation.locator('.deck-select svg').count(), 2)
  assert.deepEqual(await home.boundingBox(), wideBounds)
  assert.equal(await navigation.getByRole('button', { name: 'ショートカット' }).isVisible(), true)
  const reloadAll = await navigation.locator('.reload-all').boundingBox()
  const firstRow = await railRows.first().boundingBox()
  assert.ok(reloadAll.y >= iconBounds.y + iconBounds.height && firstRow.y >= reloadAll.y + reloadAll.height)
  await railRows.nth(1).hover()
  await railRows.nth(1).getByRole('button', { name: 'カラム設定', exact: true }).click()
  const settingsPanel = await panelWindow(app, 'edit')
  assert.equal(await settingsPanel.locator('input[value*="x.com/notifications"]').count(), 1)
  await closePanel(app, '閉じる', 'edit')
  await railRows.first().hover()
  await railRows.first().getByRole('button', { name: '再読み込み', exact: true }).click()
  await home.locator('.head-actions .spin').waitFor({ state: 'attached' })
  console.log('Always-visible narrow sidebar, wide pinning and shared column controls passed')
  async function reorderOnRail(from, to, cancel = false) {
    const before = await titles()
    const target = await railRows.nth(to).boundingBox()
    await railRows.nth(from).hover()
    await page.mouse.down()
    await page.mouse.move(target.x + 22, target.y + (to > from ? target.height - 4 : 4), { steps: 6 })
    await page.waitForSelector('.column.drag-source')
    assert.equal(
      await columns.nth(from).evaluate((el) => getComputedStyle(el, '::before').boxShadow !== 'none'),
      true,
    )
    const expected = to > from ? to + 1 : to
    assert.equal(
      await columns
        .nth(Math.min(3, expected))
        .evaluate((el, slot) => el.classList.contains('insert-' + (slot === 4 ? 'after' : 'before')), expected),
      true,
    )
    if (cancel) await page.keyboard.press('Escape')
    else if (from === 0) await snap('rail-drag')
    await page.mouse.up()
    await page.waitForSelector('.column.drag-source', { state: 'detached' })
    if (!cancel) before.splice(to, 0, ...before.splice(from, 1))
    if (!cancel)
      await until(
        async () => (await titles())[to] === before[to],
        'Reordered column did not reach its destination',
      )
    assert.deepEqual(await titles(), before)
  }
  await reorderOnRail(1, 3, true)
  await reorderOnRail(0, 2)
  await reorderOnRail(2, 0)
  await click('サイドバーを自動的に隠す')
  await page.mouse.move(660, 350)
  await page.waitForSelector('#navigation', { state: 'detached' })
  await page.waitForSelector('.app.quiet')
  // Measure from pointer entry inside the renderer, without the Playwright round trip.
  await page.locator('.reveal-tools').evaluate((edge) => {
    const app = edge.closest('.app')
    edge.addEventListener(
      'pointerover',
      () => {
        const start = performance.now()
        const observer = new MutationObserver(() => {
          if (!app.classList.contains('tools-open')) return
          window.toolbarDelay = performance.now() - start
          observer.disconnect()
        })
        observer.observe(app, { attributes: true, attributeFilter: ['class'] })
      },
      { once: true },
    )
  })
  await page.mouse.move(120, 10)
  await page.waitForSelector('.app.tools-open')
  const delay = await page.evaluate(() => window.toolbarDelay)
  assert.ok(delay >= 0 && delay < 200, 'Toolbar waited for a column hover: ' + delay + ' ms')
  await page.mouse.move(400, 300)
  await page.waitForSelector('.app.quiet', { timeout: 1600 })
  await page.mouse.move(630, 10)
  await page.waitForSelector('.app.tools-open')
  await page.mouse.move(635, 20)
  await page.waitForTimeout(350)
  assert.equal(await page.locator('.topbar').isVisible(), true)
  // The hidden CI window can report visible DOM before Chromium repaints.
  // Flush two frames just as we do for the initial and hidden captures.
  await snap('revealed')
  await checkGlass()
  await page.locator('.searchbox input').click()
  assert.equal(await page.locator('.searchbox input').evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
  assert.equal(await page.locator('.searchbox button').last().textContent(), '検索')
  await page.mouse.move(450, 300)
  await page.waitForSelector('.app.quiet', { timeout: 1600 })
  const quick = page.getByRole('searchbox', { name: 'X を検索' })
  await page.keyboard.press('Control+k')
  await page.waitForSelector('.searchbox input:focus')
  await quick.fill('富士山')
  await page.mouse.move(380, 15)
  await page.mouse.move(470, 200)
  await page.waitForTimeout(350)
  assert.equal(await quick.isVisible(), true)
  await quick.press('Enter')
  const results = page.locator('.quick-results')
  await results.locator('.post').filter({ hasText: '富士山' }).first().waitFor()
  assert.equal(await page.locator('dialog').count(), 0)
  assert.equal(await columns.count(), 4)
  await snap('search')
  await page.keyboard.press('F3')
  await quick.fill('海')
  await page.locator('.quick-submit').click()
  assert.equal(await results.locator('strong').textContent(), '海')
  await page.keyboard.press('Escape')
  await results.waitFor({ state: 'detached' })
  await page.locator('.drawer-edge').click()
  await page.waitForSelector('.app.drawer-open')
  await snap('navigation')
  await page.locator('.deck-select').click()
  assert.equal(await page.locator('dialog').count(), 0)
  // Our 1472 x 910 test window can exceed the runner's work area. Creating
  // and switching decks must not trigger startup recovery or implicit maximize.
  const placement = () => app.evaluate(() => globalThis.testDeck.getBounds())
  const beforeSwitch = await placement()
  await click('デッキの管理')
  const decks = await panelWindow(app, 'settings')
  await decks.getByRole('heading', { name: 'デッキの管理' }).waitFor()
  await decks.getByPlaceholder('デッキ名').fill('仕事')
  await closePanel(app, '作成')
  await columns.first().waitFor({ state: 'detached' })
  assert.deepEqual(await placement(), beforeSwitch)
  assert.equal(await columns.count(), 0)
  await page.locator('.deck-select').click()
  await click('メインデッキ')
  await columns.nth(3).waitFor()
  assert.deepEqual(await placement(), beforeSwitch)
  assert.equal(await page.locator('.app.maximized').count(), 0)
  assert.equal(await columns.count(), 4)
  assert.equal(await page.locator('dialog').count(), 0)
  await page.keyboard.press('F9')
  await page.waitForSelector('#navigation', { state: 'detached' })
  await page.keyboard.press('F10')
  await page.waitForSelector('.topbar .write:focus')
  assert.equal(await page.locator('.topbar [aria-controls="navigation"]').count(), 0)
  await click('操作バーを常に表示')
  await page.keyboard.press('F9')
  await page.waitForSelector('#navigation')
  await app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {
      globalThis.postItems = this.items.map((i) => i.label)
    }
  })
  await home.locator('.text').first().click({ button: 'right' })
  await until(() => app.evaluate(() => !!globalThis.postItems), 'Post menu did not open')
  assert.deepEqual((await app.evaluate(() => globalThis.postItems)).slice(0, 3), [
    '本文をコピー',
    'Xで検索',
    'Webで検索',
  ])
  for (const on of [true, false]) {
    await edit(home)
    await toggle('X のサイドバー', on)
    await toggle('ホームの投稿ボックス', on)
    await toggle('X のページヘッダー', !on)
    assert.deepEqual(await states(columnSwitches), [on, on, !on])
    await closePanel(app, '適用')
    assert.equal(await home.locator('.demo-sidebar').isVisible(), on)
    assert.equal(await home.locator('.inline-compose').isVisible(), on)
    assert.equal(await home.locator('.demo-page-header').isVisible(), !on)
    assert.equal(await columns.nth(1).locator('.demo-page-header').isVisible(), true)
    if (on) await snap('visible')
  }
  await click('設定')
  const general = await panelWindow(app, 'settings')
  assert.equal(await general.getByText('試験機能').count(), 0)
  // This is the first change from a new settings window.
  await steadySwitch(general, '常に手前に表示', true)
  await page.keyboard.press('Control+n')
  const draft = await panelWindow(app, 'compose')
  await draft.locator('textarea').fill('下書きを残す')
  const stack = () =>
    app.evaluate(({ BrowserWindow }) => {
      const all = BrowserWindow.getAllWindows()
      return [
        all.length,
        all.every((w) => w.isAlwaysOnTop()),
        all.every((w) => !w.isModal()) &&
          all.filter((w) => w.getParentWindow() === globalThis.testDeck).length === 1,
      ]
    })
  assert.deepEqual(await stack(), [3, true, true])
  await feed.evaluate((el) => (el.scrollTop = 110))
  assert.equal(await feed.evaluate((el) => el.scrollTop), 110)
  await feed.evaluate((el) => (el.scrollTop = 0))
  await closePanel(app, '閉じる', 'settings')
  assert.equal(await draft.locator('textarea').inputValue(), '下書きを残す')
  await draft.close()
  console.log('Independent non-modal windows, always-on-top and live timeline passed')
  for (const on of [true, false]) {
    await click('設定')
    await panelClick(app, '表示', 'settings')
    if (on) await toggle('画像と動画の拡大', true)
    await toggle('拡大時の保存ボタン', on)
    await toggle('投稿時刻の横の検索ボタン', on)
    if (!on) await toggle('画像と動画の拡大', false)
    const media = ['画像と動画の拡大', '投稿時刻の横の検索ボタン']
    if (on) media.push('拡大時の保存ボタン')
    assert.deepEqual(
      await states(media),
      media.map(() => on),
    )
    await closePanel(app, '閉じる')
    assert.equal(await home.locator('.demo-prior').first().isVisible(), on)
    assert.equal(await home.locator('.demo-enlarge').first().isVisible(), on)
    await home.locator('.post-picture').first().click()
    assert.equal(
      await (await panelWindow(app, 'picture')).getByRole('link', { name: '画像を保存' }).isVisible(),
      on,
    )
    await closePanel(app, '閉じる')
  }
  console.log('Demo visibility switches work without redundant state labels')
  await page.keyboard.press('F9')
  async function dragToBoundary(from, slot, cancel = false) {
    await showTitleBar(columns.nth(from))
    const cursors = () =>
      columns
        .nth(from)
        .locator('.col-head,.col-title')
        .evaluateAll((els) => els.map((el) => getComputedStyle(el).cursor))
    assert.deepEqual(await cursors(), ['default', 'default'])
    const target = await columns.nth(Math.min(3, slot)).boundingBox()
    await page.mouse.down()
    assert.deepEqual(await cursors(), ['grabbing', 'grabbing'])
    assert.equal(await page.locator('.insert-before,.insert-after').count(), 0)
    await page.mouse.move(target.x + (slot === 4 ? target.width - 6 : 6), target.y + 120, { steps: 6 })
    const line = page.locator('.insert-before,.insert-after')
    await line.waitFor()
    const marker = await line.evaluate((el) => {
      const css = getComputedStyle(el, '::after')
      return {
        x: el.getBoundingClientRect().left + parseFloat(css.left),
        width: css.width,
        outline: getComputedStyle(el).outlineStyle,
      }
    })
    assert.equal(marker.x, target.x + (slot === 4 ? target.width - 3 : 0))
    assert.equal(marker.width, '3px')
    assert.equal(marker.outline, 'none')
    if (cancel) {
      await page.keyboard.press('Escape')
      assert.deepEqual(await cursors(), ['default', 'default'])
    } else if (slot === 3) await snap('insert')
    await page.mouse.up()
    await line.waitFor({ state: 'detached' })
    assert.deepEqual(await cursors(), ['default', 'default'])
  }
  await dragToBoundary(0, 4, true)
  assert.deepEqual(await titles(), ['ホーム', '通知', '#写真部', 'ブックマーク'])
  await dragToBoundary(0, 3)
  assert.deepEqual(await titles(), ['通知', '#写真部', 'ホーム', 'ブックマーク'])
  await dragToBoundary(2, 0)
  assert.deepEqual(await titles(), ['ホーム', '通知', '#写真部', 'ブックマーク'])
  await resize(880, 720)
  await snap('small')
  await checkActions()
  const surface = page.locator('.surface')
  const area = await surface.boundingBox()
  await surface.evaluate((el) => (el.scrollLeft = 40))
  const track = page.locator('.deck-scroll-x')
  await track.waitFor()
  assert.deepEqual(await surface.boundingBox(), area)
  const scroll = () => surface.evaluate((el) => el.scrollLeft)
  const grip = await track.locator('div').boundingBox()
  await page.mouse.move(grip.x + 20, grip.y + 3)
  await page.mouse.wheel(0, 55)
  await page.waitForFunction(() => document.querySelector('.surface').scrollLeft > 40)
  for (const dx of [50, -50]) {
    const start = await scroll()
    const r = await track.locator('div').boundingBox()
    await page.mouse.move(r.x + 75, r.y + 3)
    await page.mouse.down()
    await page.mouse.move(r.x + 75 + dx, r.y - 80, { steps: 4 })
    await page.mouse.up()
    assert.ok(((await scroll()) - start) * dx > 0)
  }
  await page.mouse.move(500, 300)
  await surface.evaluate((el) => (el.scrollLeft = 0))
  await track.waitFor({ state: 'hidden' })
  await page.locator('.drawer-edge').hover()
  await page.locator('.add-button').click()
  assert.equal(await page.locator('dialog').count(), 0)
  await click('詳細を指定')
  await (await panelWindow(app, 'add')).locator('dialog.add-modal').waitFor()
  await closePanel(app, '閉じる')
  await page.locator('.drawer-edge').hover()
  await page.locator('.add-button').click()
  await snap('add')
  await click('メンション')
  await until(async () => (await titles()).at(-1) === 'メンション', 'Added column was not displayed')
  assert.equal((await titles()).at(-1), 'メンション')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  await until(async () => (await titles())[3] === 'メンション', 'Move was not reflected')
  assert.equal((await titles())[3], 'メンション')
  await page.keyboard.press('Control+1')
  await page.keyboard.press('Control+ArrowDown')
  await page.keyboard.press('Control+f')
  await page.locator('.post.selected .fav.active').waitFor()
  await page.locator('.topbar .write').click()
  await (await panelWindow(app, 'compose')).locator('textarea').fill('ローカルでテスト')
  await closePanel(app, 'ポストする', 'compose')
  await page.getByText('ローカルでテスト', { exact: true }).first().waitFor()
  assert.equal(await page.locator('.post .text').first().textContent(), 'ローカルでテスト')
  await home.locator('.deck-head-down').waitFor()
  await page.keyboard.press('Control+Shift+ArrowDown')
  await home.locator('.deck-head-up').waitFor()
  assert.ok(await feed.evaluate((el) => el.scrollTop > 0))
  await page.keyboard.press('Home')
  assert.equal(await feed.evaluate((el) => el.scrollTop), 0)
  await page.keyboard.press('Control+2')
  await columns.nth(1).locator('css=.feed').waitFor()
  await until(
    async () =>
      columns
        .nth(1)
        .evaluate((el) => el.matches('.active') && getComputedStyle(el, '::before').boxShadow !== 'none'),
    'Active outline did not move',
  )
  assert.equal(await page.locator('.column.active').count(), 1)
  await page.keyboard.press('Control+1')
  await page.keyboard.press('Control+k')
  await page.waitForSelector('.searchbox input:focus')
  await quick.fill('富士山')
  const advanced = page.locator('.searchbox').getByRole('button', { name: '詳細検索と保存済み検索' })
  await advanced.hover()
  await advanced.click()
  const search = await panelWindow(app, 'search')
  assert.equal(await search.locator('.search-form input').inputValue(), '富士山')
  await search.locator('.search-form select').selectOption('top')
  await search.locator('.search-form button').click()
  await closePanel(app, 'カラムに追加')
  assert.equal((await titles()).at(-1), '富士山')
  await edit(columns.last())
  await snap('column')
  await toggle('X のページヘッダー', false)
  await (await panelWindow(app, 'edit')).locator('dialog input').first().fill('静岡')
  await closePanel(app, '適用')
  assert.equal((await titles()).at(-1), '静岡')
  assert.equal(await columns.last().locator('.demo-page-header').isVisible(), false)
  assert.equal(await columns.nth(2).locator('.demo-page-header').isVisible(), true)
  const original = await titles()
  await edit(columns.nth(2))
  await closePanel(app, 'カラムを複製')
  assert.deepEqual(await titles(), original.toSpliced(3, 0, original[2]))
  assert.notEqual(await columns.nth(2).getAttribute('id'), await columns.nth(3).getAttribute('id'))
  await edit(columns.nth(3))
  await (await panelWindow(app, 'edit')).locator('dialog input').first().fill('複製した検索')
  await (await panelWindow(app, 'edit')).locator('input[min="300"]').fill('360')
  await toggle('X のページヘッダー', false)
  await closePanel(app, '適用')
  assert.equal((await titles())[2], original[2])
  assert.equal(await columns.nth(2).locator('.demo-page-header').isVisible(), true)
  assert.equal(await columns.nth(3).locator('.demo-page-header').isVisible(), false)
  await page.keyboard.press('F9')
  await click('設定')
  const settings = await panelWindow(app, 'settings')
  await panelClick(app, '表示', 'settings')
  const autoWidth = async () => (await home.boundingBox()).width
  const wide = await autoWidth()
  assert.equal(wide, 310 - 48)
  assert.equal((await columns.nth(3).boundingBox()).width, 360)
  // The deck and settings window render independently. Require a real click in
  // each direction and check both windows before attempting the next change.
  const wideSwitch = settings.getByRole('switch', { name: 'ポスト本文を広く表示' })
  assert.equal(await wideSwitch.isChecked(), true)
  for (const on of [false, true]) {
    await steadySwitch(settings, 'ポスト本文を広く表示', on)
    await until(
      async () =>
        (await wideSwitch.isChecked()) === on &&
        (await settings.evaluate(async () => (await window.deck.boot()).state.prefs.widePostText)) === on,
      `Widen post text did not commit in settings (expected ${on})`,
    )
    await home
      .locator(on ? '.text.wide' : '.text:not(.wide)')
      .first()
      .waitFor()
    assert.equal(await autoWidth(), on ? wide : wide + 48)
    assert.equal((await columns.nth(3).boundingBox()).width, 360)
  }
  await settings.locator('dialog select').first().selectOption('light')
  await settings.locator('#post-size').fill('22')
  await panelClick(app, 'リセット')
  await settings.locator('#post-size').fill('18')
  assert.equal(await settings.locator('#refresh-seconds').inputValue(), '60')
  await settings.locator('#refresh-seconds').fill('47')
  await snap('settings')
  await toggle('X のサイドバー', true)
  await toggle('X のページヘッダー', false)
  await settings.locator('dialog select').last().selectOption('en')
  assert.deepEqual(await states(['X sidebar', 'Inline home composer', 'X page header']), [true, false, false])
  await closePanel(app, 'Close')
  assert.equal(
    await home
      .locator('.text')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    '18px',
  )
  assert.equal((await titles())[0], 'Home')
  await snap('light')
  await page.locator('.surface').evaluate((el) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['[InternetShortcut]\r\nURL=https://x.com/notice_user'], 'link.url'))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await page.getByRole('button', { name: '@notice_user', exact: true }).first().waitFor()
  assert.equal((await titles()).at(-1), '@notice_user')
  assert.equal(await columns.last().locator('.demo-sidebar').isVisible(), true)
  assert.equal(await columns.last().locator('.demo-page-header').isVisible(), false)
  assert.equal(await home.locator('.demo-sidebar').isVisible(), false)
  await edit(columns.last())
  assert.equal(await (await panelWindow(app, 'edit')).locator('#refresh-seconds').inputValue(), '47')
  await panelClick(app, 'Remove column')
  await closePanel(app, 'Remove')
  assert.equal((await titles()).at(-1), '静岡')
  await click('Show icons only')
  await narrow.waitFor()
  await app.evaluate(({ BrowserWindow, screen }) => {
    const { x, y, width, height } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0].setBounds({
      x: x + 9,
      y: y + 8,
      width: Math.min(859, width - 9),
      height: Math.min(628, height - 8),
    })
  })
  assert.deepEqual(errors, [])
  console.log('Demo, drag, shortcuts, column deletion, navigation, actions, settings, search passed')
} catch (error) {
  await snap('failed').catch(() => {})
  console.log(
    await page
      .locator('body')
      .innerText()
      .then((t) => t.slice(-400)),
  )
  throw error
} finally {
  await app.close()
}
const saved = JSON.parse(await readFile(path.join(dir, 'deck.json'), 'utf8'))
const placementFile = path.join(dir, 'window.json')
async function savedPosition() {
  const { open, positions } = JSON.parse(await readFile(placementFile, 'utf8'))
  assert.deepEqual(open, [saved.active])
  const { display, ...bounds } = positions[saved.active]
  assert.ok(Number.isInteger(display.id) && display.workArea.width > 0 && display.workArea.height > 0)
  return bounds
}
const { maximized, ...bounds } = await savedPosition()
assert.equal(maximized, false)
assert.equal(saved.searches.length, 1)
assert.equal(new URL(saved.searches[0]).searchParams.get('q'), '富士山')
assert.equal(new URL(saved.searches[0]).searchParams.has('f'), false)
assert.equal(saved.prefs.language, 'en')
assert.equal(saved.prefs.pinToolbar, true)
assert.equal(saved.prefs.alwaysOnTop, true)
assert.equal(saved.prefs.fontSize, 18)
assert.equal(saved.prefs.defaults.refreshSeconds, 47)
assert.equal(saved.decks[0].columns[0].refreshSeconds, 60)
const again = await launch()
try {
  assert.deepEqual(
    await again.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getNormalBounds()),
    bounds,
  )
  assert.equal(
    await again.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isAlwaysOnTop()),
    true,
  )
  assert.equal((await again.titles()).at(-1), '静岡')
  assert.equal((await again.titles())[3], '複製した検索')
  assert.equal(
    await again.page
      .locator('.col-title')
      .first()
      .evaluate((el) => getComputedStyle(el).fontSize),
    '18px',
  )
  assert.equal(await again.page.getByRole('button', { name: 'Auto-hide toolbar' }).isVisible(), true)
  await again.page.waitForSelector('#navigation.narrow')
  assert.equal(await again.page.locator('.column').last().locator('.demo-page-header').isVisible(), false)
  assert.equal(await again.page.locator('.column').nth(2).locator('.demo-page-header').isVisible(), true)
  console.log('Restored settings and deck')
  if (process.platform === 'win32') {
    const checkTitle = async (maximized) => {
      const name = maximized ? 'Restore window' : 'Maximize'
      await again.page.locator('.window-buttons').getByRole('button', { name, exact: true }).waitFor()
      await again.page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))),
      )
      const actual = await again.app.evaluate(async ({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        const corner = await win.webContents.capturePage({ x: 0, y: 0, width: 8, height: 8 })
        return [win.isMaximized(), corner.toBitmap()[3]]
      })
      assert.deepEqual(actual, [maximized, maximized ? 255 : 0])
    }
    await again.click('Auto-hide toolbar')
    await again.click('Maximize')
    await checkTitle(true)
    await again.page.reload()
    await checkTitle(true)
    await again.page.mouse.move(480, 250)
    await again.page.waitForTimeout(3600)
    await again.page.waitForSelector('.app.maximized.tools-open .topbar:not([inert])')
    assert.equal(await again.page.locator('.reveal-tools').count(), 0)
    assert.ok(await again.page.getByRole('button', { name: 'Always visible while maximized' }).isDisabled())
    await again.click('Restore window')
    await checkTitle(false)
    await again.page.mouse.move(480, 250)
    await again.page.waitForSelector('.app.quiet .topbar[inert]', { state: 'attached' })
    await again.page.keyboard.press('F10')
    await again.page.getByRole('button', { name: 'Pin toolbar', exact: true }).waitFor()
    assert.deepEqual(
      await again.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds()),
      bounds,
    )
    await again.click('Maximize')
    await checkTitle(true)
    console.log('Maximize, reload and restore keep the button and title bar opacity in sync')
  }
} finally {
  await again.app.close()
}

if (process.platform === 'win32') {
  assert.deepEqual(await savedPosition(), { ...bounds, maximized: true })
  const restored = await launch()
  try {
    const { page, app, click } = restored
    const placement = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
    await page.waitForSelector('.app.maximized')
    await click('Restore window')
    await page.waitForSelector('.app:not(.maximized)')
    assert.deepEqual(await placement(), bounds)
    await page.keyboard.press('F10')
    // The search field must keep its double clicks.
    await page.locator('.searchbox input').dblclick()
    assert.equal(await page.locator('.app.maximized').count(), 0)
    await page.mouse.dblclick(125, 22)
    await page.waitForSelector('.app.maximized')
    await page.mouse.dblclick(125, 22)
    await page.waitForSelector('.app:not(.maximized)')
    assert.deepEqual(await placement(), bounds)
    await page.mouse.move(350, 250)
    await page.waitForSelector('.app.quiet')
    // Send separate clicks, without a synthetic double-click event or a
    // Windows message that presupposes successful double-click detection.
    const twice = async () => {
      await page.mouse.click(120, 22)
      await page.mouse.click(120, 22)
    }
    await twice()
    await page.waitForSelector('.app.maximized')
    await twice()
    await page.waitForSelector('.app:not(.maximized)')
    assert.deepEqual(await placement(), bounds)
    await page.mouse.move(125, 22)
    await page.mouse.down()
    await page.mouse.move(155, 45)
    await page.mouse.up()
    await until(async () => (await placement()).x === bounds.x + 30, 'Normal caption did not drag')
    await app.evaluate((_, rect) => globalThis.testDeck.setBounds(rect), bounds)
    await until(async () => (await placement()).x === bounds.x, 'Normal bounds did not reset')
    console.log('Two presses on the caption toggled the window, leaving search and drag alone')
    // The restored window uses the saved auto-hide preference.
    await page.keyboard.press('F10')
    await click('Maximize')
    await page.waitForSelector('.app.maximized')
    await page.mouse.move(120, 22)
    await page.mouse.down()
    await page.mouse.move(190, 98)
    await page.waitForSelector('.app:not(.maximized)')
    await page.mouse.up()
    const moved = await placement()
    assert.deepEqual([moved.width, moved.height], [bounds.width, bounds.height])
    assert.notDeepEqual([moved.x, moved.y], [bounds.x, bounds.y])
    console.log('Maximized restart, button restore and caption drag preserved the normal window size')
    await checkActivation(app)
  } finally {
    await restored.app.close()
  }
}

// A legacy placement may contain only a work-area-sized rectangle.
await writeFile(placementFile, JSON.stringify({ x: -80000, y: 72600, width: 20000, height: 30000 }))
const resized = await launch()
let fitted
try {
  const result = await resized.app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const actual = win.getBounds()
    return { actual, area: screen.getDisplayMatching(actual).workArea }
  })
  fitted = result.actual
  assert.deepEqual(fitted, result.area)
} finally {
  await resized.app.close()
}
const { maximized: wasMaximized, ...storedFit } = await savedPosition()
if (process.platform === 'win32') {
  assert.equal(wasMaximized, true)
  assert.ok(storedFit.width < fitted.width && storedFit.height < fitted.height)
} else assert.deepEqual(storedFit, fitted)
const smaller = await launch()
let adjusted
try {
  adjusted = await smaller.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const initial = win.getBounds()
    win.setBounds({ ...initial, width: initial.width - 96, height: initial.height - 60 })
    return { ...win.getNormalBounds(), maximized: win.isMaximized() }
  })
} finally {
  await smaller.app.close()
}
assert.deepEqual(await savedPosition(), adjusted)
console.log('Offscreen window was fitted to the work area, then resized and saved with its actual state')

async function checkActivation(app) {
  const { default: koffi } = await import('koffi')
  const user = koffi.load('user32.dll')
  const msg = user.func('intptr_t SendMessageW(void *hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam)')
  const child = user.func('void *FindWindowExW(void *parent, void *after, const char16_t *cls, void *text)')
  const pos = user.func('int SetWindowPos(void *hwnd, intptr_t after, int x, int y, int w, int h, uint32_t flags)')
  const [target, other] = await app
    .evaluate(({ BrowserWindow }) => {
      const w = globalThis.testDeck
      const other = (globalThis.peer = new BrowserWindow({
        show: false,
        opacity: 0,
        frame: false,
        width: 300,
        height: 200,
        skipTaskbar: true,
      }))
      w.setOpacity(0)
      w.setSkipTaskbar(true)
      return [w, other].map((x) => String(x.getNativeWindowHandle().readBigUInt64LE()))
    })
    .then((values) => values.map(BigInt))
  // Query WM_MOUSEACTIVATE directly on our own HWNDs. No system mouse or
  // keyboard input is generated. 1 = MA_ACTIVATE, 2 = MA_ACTIVATEANDEAT.
  const check = (button = 0x201, hit = 1) => Number(msg(target, 0x21, target, (button << 16) | hit))
  const top = (h, pin = false) => {
    const flags = 0x1 | 0x2 | 0x10 | 0x40 // Show without activating, moving or resizing
    if (!pin) pos(h, -2, 0, 0, 0, 0, flags)
    assert.equal(pos(h, pin ? -1 : 0, 0, 0, 0, 0, flags), 1)
  }
  try {
    top(target)
    assert.equal(check(), 1)
    const renderer = child(target, null, 'Chrome_RenderWidgetHostHWND', null)
    assert.ok(renderer, 'Missing Chromium window')
    const checkRenderer = () => Number(msg(renderer, 0x21, target, (0x201 << 16) | 1))
    assert.equal(checkRenderer(), 1)
    top(other)
    assert.equal(check(), 2, 'Click through to a background window')
    assert.equal(checkRenderer(), 2, 'Click through to a background Chromium page')
    assert.equal(check(0xa1, 2), 2, 'Background caption handled the first click')
    assert.equal(check(0x204), 1, 'Right click should still pass')
    top(target)
    top(other, true)
    assert.equal(check(), 1, 'Pinned window blocked the first ordinary window')
    assert.equal(checkRenderer(), 1)
    top(target, true)
    assert.equal(check(), 1)
    top(other, true)
    assert.equal(check(), 2, 'Pinned window behind a pinned peer handled the first click')
    console.log('Only background windows consumed the first left click in both z-order groups')
  } finally {
    await app.evaluate(() => {
      globalThis.peer.destroy()
      const w = globalThis.testDeck
      w.hide()
      w.setAlwaysOnTop(true)
      w.setOpacity(1)
      w.setSkipTaskbar(false)
    })
  }
}
