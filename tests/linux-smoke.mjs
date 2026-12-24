import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { linuxBundle, linuxExecutable } from './executable.mjs'
import { until } from './windows.mjs'

assert.equal(process.platform, 'linux')
assert.equal(process.arch, 'x64')
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const archive = linuxBundle + '.tar.gz'
execFileSync('sha256sum', ['--check', archive + '.sha256'], { cwd: 'out', stdio: 'inherit' })

const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'timelinedeck-smoke-')))
const profile = path.join(dir, 'profile')
const { ELECTRON_RUN_AS_NODE, ELECTRON_DISABLE_SANDBOX, ...env } = process.env
const ozone = process.argv.filter((arg) => /^--ozone-platform=(x11|wayland)$/.test(arg))

async function run(executablePath, check) {
  const electron = await _electron.launch({
    executablePath,
    chromiumSandbox: true,
    cwd: dir,
    args: ['--user-data-dir=' + profile, ...ozone],
    env: { ...env, XDG_CONFIG_HOME: dir },
    timeout: 45000,
  })
  try {
    const page = await electron.firstWindow({ timeout: 20000 })
    await page.locator('.app').waitFor({ state: 'visible', timeout: 15000 })
    const boot = await electron.evaluate(({ app }) => ({
      packaged: app.isPackaged,
      version: app.getVersion(),
      profile: app.getPath('userData'),
      executablePath: process.execPath,
      arch: process.arch,
      noSandbox: app.commandLine.hasSwitch('no-sandbox'),
    }))
    assert.deepEqual(boot, { packaged: true, version, profile, executablePath, arch: 'x64', noSandbox: false })
    return await check(electron, page)
  } finally {
    await electron.close()
  }
}

try {
  execFileSync('tar', ['-xzf', path.resolve('out', archive)], { cwd: dir })
  const executablePath = linuxExecutable(dir)
  const second = crypto.randomUUID()
  const partition = await run(executablePath, async (electron, page) => {
    await page.locator('.col-title').first().waitFor({ state: 'visible', timeout: 10000 })
    const win = await electron.browserWindow(page)
    assert.ok(await win.evaluate((w) => w.isVisible()))
    if (process.argv.includes('--require-minimize')) {
      console.log(
        'Before minimize',
        await win.evaluate((w) => ({ bounds: w.getBounds(), maximized: w.isMaximized() })),
      )
      await win.evaluate((w) => w.minimize())
      await until(() => win.evaluate((w) => w.isMinimized()), 'Deck did not minimize')
      await win.evaluate((w) => w.restore())
      await until(() => win.evaluate((w) => w.isVisible() && !w.isMinimized()), 'Deck did not return')
    }
    const first = await page.evaluate(async () => (await window.deck.boot()).state.active)
    await page.evaluate(
      async ({ first, second }) => {
        await window.deck.change(first, { type: 'preferences', patch: { theme: 'light' } })
        await window.deck.change(first, { type: 'create-deck', id: second, title: 'Linux' })
        await window.deck.capabilities.desktop.openDeck(second)
      },
      { first, second },
    )
    // The login panel of the first launch is also a window and can open at any time.
    let other
    await until(async () => {
      for (const window of electron.windows())
        if (window !== page && (await window.locator('.app').count())) other = window
      return other
    }, 'The second deck did not open')
    await other.locator('.app').waitFor({ state: 'visible', timeout: 15000 })
    assert.equal(await other.evaluate(async () => (await window.deck.boot()).state.active), second)
    assert.ok(await win.evaluate((w) => w.isVisible()))
    const partition = 'persist:deck-' + first
    await electron.evaluate(async ({ session }, key) => {
      const { cookies } = session.fromPartition(key)
      await cookies.set({
        url: 'https://example.invalid',
        name: 'linux-smoke',
        value: 'isolated',
        expirationDate: Date.now() / 1000 + 3600,
      })
      await cookies.flushStore()
    }, partition)
    return partition
  })
  await run(executablePath, async (electron, page) => {
    const state = await page.evaluate(async () => (await window.deck.boot()).state)
    assert.equal(state.prefs.theme, 'light')
    assert.equal(state.decks.find((deck) => deck.id === second)?.title, 'Linux')
    const value = await electron.evaluate(async ({ session }, key) => {
      const [item] = await session.fromPartition(key).cookies.get({ name: 'linux-smoke' })
      return item?.value
    }, partition)
    assert.equal(value, 'isolated')
  })
  console.log('Verified Linux x64 startup, two decks, settings and cookie restore', version, executablePath)
} finally {
  await rm(dir, { force: true, recursive: true })
}
