// Optional network smoke test. Uses a new, signed-out profile and never submits the form.
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { capturePicker } from './auth-picker.mjs'
const dir = await mkdtemp(path.resolve('.test-login-'))
console.log('Profile:', dir)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const executablePath = process.argv.includes('--packaged')
  ? path.resolve('out/MyTweetDeck-win32-x64/MyTweetDeck.exe')
  : undefined
const app = await _electron.launch({
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir],
  executablePath,
  env,
  timeout: 20000,
})
let clearedOnQuit = false
app.process().stderr.on('data', (chunk) => {
  const message = String(chunk)
  if (message.includes('shutdown: cleared before quit')) clearedOnQuit = true
  if (message.includes('shutdown:')) console.log(message.trim())
})
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), dir)
  const errors = []
  await app.evaluate(({ BrowserWindow, app }) => {
    BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false)
    for (const name of ['window-all-closed', 'before-quit', 'will-quit', 'quit'])
      app.on(name, () => console.error('shutdown:', name))
    process.on('uncaughtExceptionMonitor', (error) => console.error('shutdown:', String(error)))
  })
  page.on('pageerror', (err) => errors.push(err.message))
  await page.keyboard.press('F10')
  await page.getByRole('button', { name: 'X にログイン' }).click()
  await page.waitForSelector('#web-login')
  const visible = await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    for (let i = 0; i < 60; ++i) {
      const child = win.contentView.children.find((c) => c.children.length)
      const wc = child?.children[0].webContents
      if (wc && !wc.isLoading() && wc.getURL()) {
        const text = await wc.executeJavaScript('document.body?.innerText?.slice(0,420)||""').catch(() => '')
        if (/Sign in|ログイン|メールアドレスまたはユーザー名|email or username/i.test(text)) {
          wc.setBackgroundThrottling(false)
          wc.invalidate()
          await wc.executeJavaScript(
            'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
          )
          return {
            visible: child.getVisible(),
            bounds: child.getBounds(),
            url: wc.getURL(),
            text,
            image: (await wc.capturePage()).toDataURL(),
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 350))
    }
    return {}
  })
  const { image, ...info } = visible
  if (image) await writeFile(path.join(dir, 'login.png'), Buffer.from(image.split(',')[1], 'base64'))
  console.log(info, errors)
  assert.deepEqual(errors, [])
  assert.ok(info.visible, await page.locator('#web-login').innerText())
  assert.match(info.text, /Sign in|ログイン|メールアドレスまたはユーザー名|email or username/i)
  await page.getByRole('button', { name: '別の認証方法' }).click()
  const methods = page.locator('.auth-methods [data-auth]')
  await methods.first().waitFor()
  console.log('X sign-in choices:', await methods.allTextContents())
  await capturePicker(app, page, path.join(dir, 'auth-options.png'))
  await page.locator('button[data-auth=email]').click()
  await page.waitForSelector('#web-login')
  const focused = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].contentView.children[0].children[0].webContents
    for (let i = 0; i < 20; i++) {
      if (await wc.executeJavaScript('document.activeElement instanceof HTMLInputElement')) return true
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return false
  })
  assert.equal(focused, true, 'X input not focused')
  await app.evaluate(({ BrowserWindow, app }) => {
    const session = BrowserWindow.getAllWindows()[0].contentView.children[0].children[0].webContents.session
    const clear = session.clearCache.bind(session)
    let done = false
    session.clearCache = async () => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      await clear()
      done = true
    }
    app.once('will-quit', () => console.error('shutdown:', done ? 'cleared before quit' : 'cleanup incomplete'))
  })
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await page.waitForSelector('#web-login', { state: 'detached' })
  console.log('Login form opened and closed')
} finally {
  const timer = setTimeout(() => {
    console.error('Test app did not exit')
    process.exitCode = 1
    app.process().kill()
  }, 25000)
  try {
    const closing = app.waitForEvent('close', { timeout: 30000 })
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close()).catch(() => {})
    await closing
  } finally {
    clearTimeout(timer)
  }
}
assert.ok(clearedOnQuit, 'Login session cleanup must finish before Chromium shuts down')
