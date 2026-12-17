import { executablePath } from './executable.mjs'
// Exercise the same renderer and native web views as the installed app, without X traffic.
import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { initialState, defaults, makeColumn, register, id } from '@timelinedeck/core/model'
import { closePanel, paintHiddenWindow, panelWindow, until } from './windows.mjs'
import { showTitleBar } from './titlebar.mjs'
import { testTimelineHeads } from './timeline-heads.mjs'

const dir = await mkdtemp(path.resolve('.test-tiles-'))
console.log('Profile:', dir)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  env,
  args: [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir, '--test-deck'],
})
try {
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  const resize = (h) => app.evaluate((_, h) => globalThis.testDeck.setContentSize(1390, h), h)
  await resize(840)
  const state = initialState()
  state.prefs = { ...state.prefs, pinSidebar: true }
  assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
  await page.reload()
  const tiles = page.locator('.column')
  const rows = page.locator('.rail-column')
  const groups = page.locator('.tile-stack')
  const first = groups.first()
  const heights = () =>
    first.locator('.column').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
  const closeTo = (a, b) => Math.abs(a - b) <= 1
  const equal = async () => {
    const [a, b] = await heights()
    return closeTo(a, b)
  }
  const layout = () =>
    groups.evaluateAll((els) =>
      els.map((el) => Array.from(el.querySelectorAll('.col-title'), (n) => n.textContent)),
    )
  await rows.nth(3).waitFor()
  assert.deepEqual(await layout(), [['ホーム'], ['通知'], ['#写真部'], ['ブックマーク']])
  const drag = async (source, x, y, marker) => {
    await source.hover({ position: { x: 28, y: 18 } })
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 6 })
    if (marker) {
      const [side, count] = marker
      const marked = page.locator('.rail-column[data-insert="' + side + '"]')
      await until(async () => (await marked.count()) === count, 'Wrong sidebar insertion marker ' + side)
      const vertical = side === 'left' || side === 'right'
      assert.equal(await page.locator('.rail-column[data-insert]').count(), count)
      assert.ok(
        await marked.evaluateAll(
          (els, vertical) =>
            els.every((el) => {
              const line = getComputedStyle(el, '::after')
              return vertical
                ? parseFloat(line.height) >= el.clientHeight && parseFloat(line.width) === 3
                : parseFloat(line.width) > el.clientWidth / 2 && parseFloat(line.height) === 3
            }),
          vertical,
        ),
      )
      if (vertical) assert.equal(await page.locator('.column.insert-' + side).count(), count)
    }
    await page.mouse.up()
  }
  async function place(from, to, right, count) {
    const box = await rows.nth(to).boundingBox()
    await drag(
      rows.nth(from).locator('.rail-target'),
      box.x + box.width * (right ? 0.75 : 0.25),
      box.y + box.height / 2,
      [right ? 'right' : 'left', count],
    )
  }
  await place(2, 0, false, 1)
  await until(async () => (await groups.count()) === 3, 'Left drop did not stack above')
  await place(2, 1, true, 2)
  await until(async () => (await groups.count()) === 2, 'Right drop did not stack below')
  assert.deepEqual(await layout(), [['#写真部', 'ホーム', '通知'], ['ブックマーク']])
  const gaps = await rows.evaluateAll((els) =>
    els.slice(1).map((el, i) => el.getBoundingClientRect().top - els[i].getBoundingClientRect().bottom),
  )
  assert.ok(gaps[2] > gaps[1])
  await place(3, 1, false, 3)
  await until(async () => (await layout())[0][0] === 'ブックマーク', 'Left half should prepend to the whole stack')
  await place(0, 1, true, 4)
  await until(async () => (await layout())[0][3] === 'ブックマーク', 'Right half should append to the whole stack')
  const secondRow = await rows.nth(1).boundingBox()
  await drag(rows.last().locator('.rail-target'), secondRow.x + secondRow.width * 0.8, secondRow.y + 3, [
    'before',
    1,
  ])
  await until(async () => (await layout())[0][1] === 'ブックマーク', 'Upper edge should override the right half')
  await drag(rows.nth(1).locator('.rail-target'), secondRow.x + 20, secondRow.y + 2 * secondRow.height)
  await until(async () => (await layout())[0][2] === 'ブックマーク', 'Lower edge should override the left half')
  const lastRow = await rows.last().boundingBox()
  await drag(rows.nth(2).locator('.rail-target'), lastRow.x + 20, lastRow.y + lastRow.height + 5, ['after', 1])
  await until(async () => (await groups.count()) === 2, 'Dropping below the last stack did not detach')
  assert.deepEqual(await layout(), [['#写真部', 'ホーム', '通知'], ['ブックマーク']])
  console.log('Sidebar group ends and internal boundaries passed')
  const outline = () => page.locator('.column.active').evaluate((el) => getComputedStyle(el, '::before').boxShadow)
  const normal = await outline()
  const railNumbers = rows.locator('.rail-number')
  const selection = () =>
    page.locator('.rail-column:has([aria-current])').evaluate((el) => {
      const style = getComputedStyle(el)
      return [
        style.backgroundColor,
        style.getPropertyValue('--tile-selection').trim() === style.getPropertyValue('--number-color').trim(),
      ]
    })
  const [usual, numbered] = await selection()
  assert.equal(numbered, false)
  assert.equal(await railNumbers.count(), 0)
  const targetBounds = await rows.first().locator('.rail-target').boundingBox()
  await page.keyboard.down('Control')
  await page.waitForSelector('.tile-number')
  const bright = await page
    .locator('.tile-number')
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor)
  assert.ok((await outline()).includes(bright))
  assert.ok(!normal.includes(bright))
  assert.deepEqual(await page.locator('.tile-number').allTextContents(), ['1', '2', '3', '4'])
  assert.deepEqual(await railNumbers.allTextContents(), ['1', '2', '3', '4'])
  const [highlight, matchesNumber] = await selection()
  assert.ok(matchesNumber && highlight !== usual)
  assert.ok(
    await railNumbers.evaluateAll(
      (els, color) => els.every((el) => el.offsetWidth && getComputedStyle(el).backgroundColor === color),
      bright,
    ),
  )
  assert.deepEqual(await rows.first().locator('.rail-target').boundingBox(), targetBounds)
  for (const [key, index] of [
    ['Home', 0],
    ['ArrowRight', 1],
    ['ArrowRight', 2],
    ['ArrowRight', 3],
    ['ArrowLeft', 2],
    ['End', 3],
  ]) {
    await page.keyboard.press(key)
    await until(
      () => tiles.nth(index).evaluate((el) => el.classList.contains('active')),
      'Wrong focus after Ctrl+' + key,
    )
  }
  await page.keyboard.up('Control')
  await page.locator('.tile-number').first().waitFor({ state: 'detached' })
  assert.equal(await railNumbers.count(), 0)
  assert.equal((await selection())[1], false)
  assert.equal(await outline(), normal)
  console.log('Both sidebar drop directions, column spacing, Ctrl overlay and reading order passed')
  const divider = page.locator('.tile-divider').first()
  async function resizePair(by) {
    const box = await divider.boundingBox()
    const x = box.x + box.width / 2
    await page.mouse.move(x, box.y + 3)
    await page.mouse.down()
    await page.mouse.move(x, box.y + 3 + by, { steps: 5 })
    await page.mouse.up()
  }
  const initial = await heights()
  await resizePair(52)
  await until(async () => closeTo((await heights())[0], initial[0] + 52), 'Divider drag failed')
  assert.ok(closeTo((await heights())[2], initial[2]))
  await divider.dblclick()
  await until(equal, 'Double-click did not equalize adjacent tiles')
  const edit = async (index, unit, value) => {
    await showTitleBar(tiles.nth(index))
    await tiles.nth(index).getByRole('button', { name: 'タイル設定' }).click()
    const editor = await panelWindow(app, 'edit')
    await editor.getByLabel('高さの単位').selectOption(unit)
    await editor.getByLabel('タイルの高さ', { exact: true }).fill(String(value))
    await closePanel(app, '適用', 'edit')
  }
  await edit(0, '%', 40)
  const area = async () => (await first.boundingBox()).height
  await until(async () => closeTo((await heights())[0], (await area()) * 0.4), '40% was not applied')
  await resize(715)
  await until(
    async () => closeTo((await heights())[0], (await area()) * 0.4),
    'Fluid height did not follow resize',
  )
  const lock = (i) => tiles.nth(i).locator('.height-lock')
  assert.equal(await lock(3).count(), 0)
  assert.equal(await rows.nth(3).locator('.height-lock').count(), 0)
  await showTitleBar(tiles.first())
  await lock(0).click()
  await tiles.first().locator('.locked').waitFor()
  const [pinned] = await heights()
  await resize(890)
  await edit(1, 'px', 211)
  await until(async () => (await heights())[1] === 211, 'Pixel height was not applied')
  assert.equal((await heights())[0], pinned)
  await resizePair(-36)
  await until(async () => (await heights())[0] === pinned - 36, 'Direct drag of locked boundary failed')
  assert.equal((await heights())[1], 247)
  await showTitleBar(tiles.nth(1))
  await lock(1).click()
  await page.locator('.tile-tools .icon').click()
  await until(async () => {
    const [a, b, c] = await heights()
    return a === pinned - 36 && closeTo(b, c)
  }, 'Equalize changed a lock or missed a tile')
  await resize(705)
  await until(async () => {
    const [a, b, c] = await heights()
    return a === pinned - 36 && closeTo(b, c)
  }, 'Height lock lost on resize')
  console.log('Percentage settings, divider resizing, double-click, locks, equalization and resize passed')
  const dest = await tiles.nth(1).boundingBox()
  await showTitleBar(tiles.last())
  await drag(tiles.last().locator('.col-head'), dest.x + dest.width / 2, dest.y + dest.height * 0.75)
  await until(async () => (await groups.count()) === 1, 'Title bar did not stack below')
  assert.deepEqual(await layout(), [['#写真部', 'ホーム', 'ブックマーク', '通知']])
  assert.equal(await lock(2).count(), 1)
  await page.reload()
  await page.waitForSelector('.column .height-lock.locked')
  assert.deepEqual(await layout(), [['#写真部', 'ホーム', 'ブックマーク', '通知']])
  assert.equal((await heights())[0], pinned - 36)
  const saved = JSON.parse(await readFile(path.join(dir, 'deck.json'), 'utf8'))
  assert.equal(saved.decks[0].columns[0].height.value, pinned - 36)
  const target = await tiles.nth(1).boundingBox()
  await showTitleBar(tiles.nth(2))
  await drag(tiles.nth(2).locator('.col-head'), target.x + target.width - 5, target.y + 70)
  await until(async () => (await groups.count()) === 2, 'Tile did not detach')
  assert.deepEqual(await layout(), [['#写真部', 'ホーム', '通知'], ['ブックマーク']])
  const boundary = (await groups.nth(1).boundingBox()).x
  await showTitleBar(tiles.nth(1))
  await drag(tiles.nth(1).locator('.col-head'), boundary - 8, 180)
  await until(async () => (await groups.count()) === 3, 'Missing new column at internal boundary')
  assert.deepEqual(await layout(), [['#写真部', '通知'], ['ホーム'], ['ブックマーク']])
  await edit(1, 'px', 147)
  await until(async () => (await heights())[1] === 147, 'Expected blank space below two locked tiles')
  const edge = (await groups.nth(1).boundingBox()).x
  await showTitleBar(tiles.last())
  await drag(tiles.last().locator('.col-head'), edge - 6, 610)
  await until(
    async () => (await layout())[1]?.[0] === 'ブックマーク',
    'Missing drop in blank area below locked stack',
  )
  assert.deepEqual(await layout(), [['#写真部', '通知'], ['ブックマーク'], ['ホーム']])
  await showTitleBar(tiles.last())
  await drag(tiles.last().locator('.col-head'), edge + 8, 180)
  await until(
    async () => (await layout())[1]?.[0] === 'ホーム',
    'Right side of boundary did not insert before target',
  )
  assert.deepEqual(await layout(), [['#写真部', '通知'], ['ホーム'], ['ブックマーク']])
  console.log('Restored the stack and inserted new columns from either side of a boundary, including blank space')

  const lastTile = tiles.last()
  const closeTile = lastTile.getByRole('button', { name: 'タイルを閉じる', exact: true })
  const opacity = () => closeTile.evaluate((el) => Number(getComputedStyle(el).opacity))
  const moveToBody = () => lastTile.hover({ position: { x: 65, y: 70 } })
  await moveToBody()
  await showTitleBar(lastTile)
  assert.equal(await closeTile.isDisabled(), true)
  const dimmed = await opacity()
  const box = await closeTile.boundingBox()
  const center = [box.x + box.width / 2, box.y + box.height / 2]
  await page.mouse.move(...center)
  await page.mouse.down()
  await until(() => closeTile.isEnabled(), 'Close tile did not enable')
  await page.mouse.up()
  assert.ok(dimmed > 0 && dimmed < (await opacity()))
  await moveToBody()
  await page.waitForSelector('.show-head', { state: 'detached' })
  await showTitleBar(lastTile)
  assert.equal(await closeTile.isDisabled(), true)
  await page.mouse.click(...center)
  await until(() => closeTile.isEnabled(), 'Close tile did not enable after showing the title again')
  assert.equal(await tiles.count(), 4)
  await closeTile.click()
  await until(async () => (await tiles.count()) === 3, 'Close tile did not remove the tile')
  assert.deepEqual(await layout(), [['#写真部', '通知'], ['ホーム']])

  await moveToBody()
  await lastTile.getByRole('button', { name: '再読み込み', exact: true }).focus()
  await page.keyboard.press('Tab')
  await until(() => closeTile.isEnabled(), 'Keyboard focus did not enable Close tile')
  await page.keyboard.press('Tab')
  assert.ok(await closeTile.evaluate((el) => el === document.activeElement))

  const account = { id: id(), handle: 'test', name: 'Test', color: '#0066cc', badge: 'T' }
  const native = register(initialState(), account)
  native.prefs = { ...native.prefs, pinSidebar: false, pageZoom: 80 }
  native.decks[0].columns = [1, 2, 3].map((n) =>
    makeColumn(account, 'lists', { ...defaults, refreshSeconds: 0 }, 'https://x.com/i/lists/32' + n),
  )
  const [a, b] = native.decks[0].columns
  native.decks[0].columns[2].height = { unit: 'px', value: 140 }
  a.stack = b.stack = a.id
  await app.evaluate(({ session }, profile) => {
    session.fromPartition('persist:deck-' + profile).protocol.handle(
      'https',
      () =>
        new Response('<main data-testid="primaryColumn"><article data-testid="tweet">Post</article></main>', {
          headers: { 'content-type': 'text/html' },
        }),
    )
  }, account.id)
  assert.ok(await page.evaluate((s) => window.deck.seed(s), native))
  await page.reload()
  await page.waitForSelector('.column .web')
  const frames = () =>
    app.evaluate(async () => {
      const hosts = globalThis.testDeck.contentView.children.filter((h) => h.getVisible())
      return Promise.all(
        hosts.map(async (h) => {
          const wc = h.children[0].webContents
          return {
            bounds: h.getBounds(),
            url: wc.getURL(),
            number: await wc.executeJavaScript('document.querySelector(".deck-tile-number")?.textContent || ""'),
            color: await wc.executeJavaScript(
              'document.querySelector(".deck-tile-number") ? getComputedStyle(document.querySelector(".deck-tile-number")).backgroundColor : ""',
            ),
          }
        }),
      )
    })
  await until(
    async () => (await frames()).filter((f) => f.url.includes('/lists/')).length === 3,
    'Missing native tiles',
  )
  const [top, bottom, right] = (await frames()).sort((a, b) => a.url.localeCompare(b.url)).map((f) => f.bounds)
  assert.ok(top.x + top.width <= right.x)
  assert.ok(top.y + top.height + 5 <= bottom.y)
  assert.ok(right.height > 300)
  assert.equal(await lock(2).count(), 0)
  const ctrl = (type) =>
    app.evaluate((_, type) => {
      const host = globalThis.testDeck.contentView.children.find((h) =>
        h.children[0].webContents.getURL().endsWith('321'),
      )
      host.children[0].webContents.sendInputEvent({ type, keyCode: 'Control' })
    }, type)
  await ctrl('keyDown')
  await until(
    async () =>
      (await frames())
        .map((f) => f.number)
        .sort()
        .join('') === '123',
    'Missing native number overlays',
  )
  assert.ok((await frames()).every((f) => f.color === bright))
  await ctrl('keyUp')
  await until(async () => (await frames()).every((f) => !f.number), 'Native number overlay stuck')
  console.log('Native X views at 80% have disjoint bounds and display their numbers while Ctrl is held')
  // Native activation shows and hides the window. On Windows that can throttle
  // later hidden captures, so run it last, apart from the refresh fixtures.
  await testTimelineHeads(app, page)
} finally {
  await app.close()
}
