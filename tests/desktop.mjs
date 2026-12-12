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
  await snap('deck')
  assert.deepEqual(await titles(), ['ホーム', '通知', '#写真部', 'ブックマーク'])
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
  await page.locator('dialog input').first().fill('静岡')
  await click('適用')
  assert.equal((await titles()).at(-1), '静岡')
  await click('設定')
  await click('表示')
  await page.locator('dialog select').first().selectOption('light')
  await snap('settings')
  await page.locator('dialog select').last().selectOption('en')
  await click('Close')
  assert.equal((await titles())[0], 'Home')
  await snap('light')
  await page.locator('.surface').evaluate((el) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['[InternetShortcut]\r\nURL=https://x.com/notice_user'], 'link.url'))
    el.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await page.getByRole('button', { name: '@notice_user', exact: true }).first().waitFor()
  assert.equal((await titles()).at(-1), '@notice_user')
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
const again = await launch()
try {
  assert.equal((await again.titles()).at(-1), '静岡')
  console.log('Restored settings and deck')
} finally {
  await again.app.close()
}
