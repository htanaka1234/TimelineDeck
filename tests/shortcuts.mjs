import { executablePath } from './executable.mjs'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { closePanel, paintHiddenWindow, panelWindow, until } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-shortcuts-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env

async function launch(run) {
  const app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
    env,
  })
  try {
    const page = await app.firstWindow()
    await paintHiddenWindow(app, page)
    await run(app, page)
  } finally {
    await app.close()
  }
}
const saved = (page) => page.evaluate(async () => (await window.deck.boot()).state.prefs.shortcuts ?? {})
const row = (panel, action) => panel.locator(`[data-action="${action}"]`)
const keys = (panel, action) => row(panel, action).locator('.shortcut-key .chip').allTextContents()
const press = async (panel, action, name, key) => {
  await row(panel, action).getByRole('button', { name, exact: true }).click()
  await panel.locator('.key-recorder:focus').waitFor()
  await panel.keyboard.press(key)
}

await launch(async (app, page) => {
  await page.keyboard.press('Shift+?')
  const panel = await panelWindow(app, 'settings')
  await panel.getByRole('heading', { name: 'ショートカットキー', exact: true }).waitFor()
  assert.deepEqual(await keys(panel, 'search'), ['Ctrl + K', 'F3'])

  await press(panel, 'sidebar', 'F9', 'Control+j')
  await until(async () => (await keys(panel, 'sidebar'))[0] === 'Ctrl + J', 'The key was not changed')
  assert.deepEqual(await saved(page), { sidebar: ['Ctrl+J'] })

  // Esc cancels without closing the window.
  await press(panel, 'like', 'キーを追加', 'Escape')
  await panel.locator('.key-recorder').waitFor({ state: 'detached' })
  assert.equal(panel.isClosed(), false)
  await press(panel, 'like', 'キーを追加', 'Control+c')
  await row(panel, 'like').getByRole('alert').getByText('このキーは割り当てられません').waitFor()
  await panel.keyboard.press('Control+b')
  await row(panel, 'like').getByText('「ブックマーク」で使用中です').waitFor()
  assert.deepEqual(await saved(page), { sidebar: ['Ctrl+J'] })
  await row(panel, 'like').getByRole('button', { name: '割り当てる' }).click()
  await until(async () => (await keys(panel, 'bookmark')).length === 0, 'The old owner kept the key')
  assert.deepEqual(await keys(panel, 'like'), ['Ctrl + L', 'Ctrl + B'])

  await press(panel, 'fullscreen', 'F11', 'g')
  await row(panel, 'fullscreen').getByRole('alert').getByText('F1〜F24').waitFor()
  await panel.keyboard.press('F8')
  await until(async () => (await keys(panel, 'fullscreen'))[0] === 'F8', 'The fullscreen key was not changed')
  await closePanel(app, '閉じる', 'settings')
})

await launch(async (app, page) => {
  assert.deepEqual(await saved(page), {
    sidebar: ['Ctrl+J'],
    like: ['Ctrl+L', 'Ctrl+B'],
    bookmark: [],
    fullscreen: ['F8'],
  })
  const sidebar = page.locator('#navigation')
  await sidebar.waitFor()
  await page.keyboard.press('F9')
  await page.keyboard.press('Control+j')
  await page.mouse.move(660, 350)
  await sidebar.waitFor({ state: 'detached' })
  await page.keyboard.press('Control+j')
  await sidebar.waitFor()

  // Fullscreen is handled before the page. Replace the window call so a hidden test window stays hidden.
  const win = await app.browserWindow(page)
  const calls = await win.evaluate(async (win) => {
    const calls = []
    win.setFullScreen = (value) => calls.push(value)
    for (const keyCode of ['F11', 'F8'])
      for (const type of ['keyDown', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode })
    await new Promise((resolve) => setTimeout(resolve, 300))
    return calls
  })
  assert.deepEqual(calls, [true])

  await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 8 }))
  const panel = await panelWindow(app, 'settings')
  await row(panel, 'bookmark').getByRole('button', { name: '初期値に戻す' }).click()
  await row(panel, 'bookmark').getByRole('button', { name: '割り当てる' }).click()
  await until(async () => (await keys(panel, 'like')).length === 1, 'Reset did not take the key back')
  await panel.getByRole('button', { name: 'すべて初期値に戻す' }).click()
  await until(async () => !Object.keys(await saved(page)).length, 'The shortcuts were not reset')
  assert.deepEqual(await keys(panel, 'fullscreen'), ['F11'])
  await closePanel(app, '閉じる', 'settings')
})
console.log('Shortcuts can be changed, moved, saved and reset')
