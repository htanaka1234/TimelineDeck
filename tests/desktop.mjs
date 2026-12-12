import assert from 'node:assert/strict'
import path from 'node:path'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { _electron } from 'playwright-core'

const dir = await mkdtemp(path.resolve('.test-desktop-'))
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/MyTweetDeck-win32-x64/MyTweetDeck.exe')
  : undefined
const args = [...(executablePath ? [] : ['.']), '--user-data-dir=' + dir, '--test-deck']
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
console.log('Profile:', dir)
async function launch() {
  const app = await _electron.launch({ args, env, executablePath, timeout: 25000 })
  const errors = []
  const page = await app.firstWindow({ timeout: 12000 })
  page.setDefaultTimeout(12000)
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
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false),
  )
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
  assert.deepEqual(await titles(), ['ホーム', '通知', '#写真部', 'ブックマーク'])
  const columns = page.locator('.column')
  const home = columns.first()
  const toggle = (name, on) => page.getByRole('switch', { name }).setChecked(on)
  const states = () => page.locator('dialog .visibility-state').allTextContents()
  await page.mouse.move(400, 300)
  await page.waitForSelector('.app.quiet')
  await snap('quiet')
  const left = await home.evaluate((el) => el.getBoundingClientRect().left)
  await page.locator('.drawer-edge').hover()
  await page.waitForSelector('#navigation')
  assert.equal(await home.evaluate((el) => el.getBoundingClientRect().left), left)
  await page.locator('.drawer-brand').hover()
  await snap('preview')
  await page.mouse.move(660, 350)
  await page.waitForSelector('#navigation', { state: 'detached' })
  await page.locator('.drawer-edge').hover()
  await click('サイドバーを固定')
  await page.mouse.move(660, 350)
  assert.ok((await home.evaluate((el) => el.getBoundingClientRect().left)) > left + 160)
  await snap('drawer')
  await click('サイドバーを閉じる')
  await page.waitForSelector('#navigation', { state: 'detached' })
  await page.waitForSelector('.app.quiet')
  await page.mouse.move(120, 10)
  await page.waitForSelector('.app.tools-open')
  await page.locator('#toggle-sidebar').click()
  await page.waitForSelector('.app.drawer-open')
  await page.locator('#toggle-sidebar').click()
  await page.waitForSelector('#navigation', { state: 'detached' })
  await page.keyboard.press('F10')
  await page.waitForSelector('#toggle-sidebar:focus')
  await click('操作バーを常に表示')
  await page.keyboard.press('F9')
  await page.waitForSelector('#navigation')
  await app.evaluate(({ Menu }) => {
    Menu.prototype.popup = function () {
      globalThis.postItems = this.items.map((i) => i.label)
    }
  })
  await home.locator('.text').first().click({ button: 'right' })
  await page.waitForTimeout(180)
  assert.deepEqual((await app.evaluate(() => globalThis.postItems)).slice(0, 3), [
    'コピー',
    'Xで検索',
    'Webで検索',
  ])
  for (const on of [true, false]) {
    await home.getByRole('button', { name: 'カラム設定' }).click()
    await toggle('X のサイドバー', on)
    await toggle('ホームの投稿ボックス', on)
    await toggle('X のページヘッダー', !on)
    assert.deepEqual(await states(), on ? ['表示', '表示', '非表示'] : ['非表示', '非表示', '表示'])
    await click('適用')
    assert.equal(await home.locator('.demo-sidebar').isVisible(), on)
    assert.equal(await home.locator('.inline-compose').isVisible(), on)
    assert.equal(await home.locator('.demo-page-header').isVisible(), !on)
    assert.equal(await columns.nth(1).locator('.demo-page-header').isVisible(), true)
    if (on) await snap('visible')
  }
  for (const on of [true, false]) {
    await click('設定')
    await click('試験機能')
    await toggle('拡大時の保存ボタン', on)
    await toggle('投稿時刻の横の検索ボタン', on)
    if (!on) await toggle('画像と動画の拡大ボタン', false)
    assert.deepEqual(await states(), Array(3).fill(on ? '表示' : '非表示'))
    await click('閉じる')
    assert.equal(await home.locator('.demo-prior').first().isVisible(), on)
    assert.equal(await home.locator('.demo-enlarge').first().isVisible(), on)
    await home.locator('.post-picture').first().click()
    assert.equal(await page.getByRole('link', { name: '画像を保存' }).isVisible(), on)
    await click('閉じる')
  }
  console.log('Demo visibility switches and state labels passed')
  await page.keyboard.press('F9')
  const heads = page.locator('.col-head')
  await heads.first().dragTo(heads.nth(2))
  assert.deepEqual(await titles(), ['通知', '#写真部', 'ホーム', 'ブックマーク'])
  await heads.nth(2).dragTo(heads.first())
  assert.deepEqual(await titles(), ['ホーム', '通知', '#写真部', 'ブックマーク'])
  await resize(1080, 720)
  await snap('small')
  await page.locator('.add-button').click()
  await snap('add')
  await click('メンション')
  assert.equal((await titles()).at(-1), 'メンション')
  await page.keyboard.press('Control+Shift+ArrowLeft')
  assert.equal((await titles())[3], 'メンション')
  await page.keyboard.press('Control+1')
  await page.keyboard.press('Control+ArrowDown')
  await page.keyboard.press('Control+f')
  assert.equal(await page.locator('.post.selected .fav.active').count(), 1)
  await page.keyboard.press('Control+n')
  await page.locator('textarea').fill('ローカルでテスト')
  await click('ポストする')
  assert.equal(await page.locator('.post .text').first().textContent(), 'ローカルでテスト')
  await page.keyboard.press('Control+k')
  await page.locator('.search-form input').fill('富士山')
  await click('検索')
  await click('カラムに追加')
  assert.equal((await titles()).at(-1), '富士山')
  await page.locator('.col-head .head-actions button:last-child').last().click()
  await snap('column')
  await toggle('X のページヘッダー', false)
  await page.locator('dialog input').first().fill('静岡')
  await click('適用')
  assert.equal((await titles()).at(-1), '静岡')
  assert.equal(await columns.last().locator('.demo-page-header').isVisible(), false)
  assert.equal(await columns.nth(2).locator('.demo-page-header').isVisible(), true)
  const original = await titles()
  await columns.nth(2).getByRole('button', { name: 'カラム設定' }).click()
  await click('カラムを複製')
  assert.deepEqual(await titles(), original.toSpliced(3, 0, original[2]))
  assert.notEqual(await columns.nth(2).getAttribute('id'), await columns.nth(3).getAttribute('id'))
  await columns.nth(3).getByRole('button', { name: 'カラム設定' }).click()
  await page.locator('dialog input').first().fill('複製した検索')
  await toggle('X のページヘッダー', false)
  await click('適用')
  assert.equal((await titles())[2], original[2])
  assert.equal(await columns.nth(2).locator('.demo-page-header').isVisible(), true)
  assert.equal(await columns.nth(3).locator('.demo-page-header').isVisible(), false)
  await page.keyboard.press('F9')
  await click('設定')
  await click('表示')
  await page.locator('dialog select').first().selectOption('light')
  await page.locator('#post-size').fill('22')
  await click('リセット')
  await page.locator('#post-size').fill('18')
  await snap('settings')
  await toggle('X のサイドバー', true)
  await toggle('X のページヘッダー', false)
  await page.locator('dialog select').last().selectOption('en')
  assert.deepEqual(await states(), ['Shown', 'Hidden', 'Hidden'])
  await click('Close')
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
  await page.locator('.col-head .head-actions button:last-child').last().click()
  await click('Remove column')
  await click('Remove')
  assert.equal((await titles()).at(-1), '静岡')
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
assert.equal(saved.searches.length, 1)
assert.equal(saved.prefs.language, 'en')
assert.equal(saved.prefs.pinToolbar, true)
assert.equal(saved.prefs.fontSize, 18)
const again = await launch()
try {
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
  assert.equal(await again.page.locator('.column').last().locator('.demo-page-header').isVisible(), false)
  assert.equal(await again.page.locator('.column').nth(2).locator('.demo-page-header').isVisible(), true)
  console.log('Restored settings and deck')
} finally {
  await again.app.close()
}
