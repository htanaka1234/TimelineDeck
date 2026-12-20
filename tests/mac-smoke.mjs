import assert from 'node:assert/strict'
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { macBundle, macBinary } from './executable.mjs'
import { _electron } from 'playwright-core'

assert.equal(process.platform, 'darwin', 'Run the packaged smoke test on macOS')
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const profile = await realpath(await mkdtemp(path.join(os.tmpdir(), 'timelinedeck-smoke-')))
const executablePath = path.join(macBundle, macBinary)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
let electron
try {
  electron = await _electron.launch({
    executablePath,
    args: ['--user-data-dir=' + profile, '--test-deck'],
    env,
    timeout: 45000,
  })
  const page = await electron.firstWindow({ timeout: 20000 })
  await page.locator('.app').waitFor({ state: 'visible', timeout: 15000 })
  await page.locator('.col-title').first().waitFor({ state: 'visible', timeout: 10000 })
  const boot = await electron.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    version: app.getVersion(),
    profile: app.getPath('userData'),
    arch: process.arch,
  }))
  assert.deepEqual(boot, { packaged: true, version, profile, arch: process.arch })
  // No registry or .exe picker on macOS. Intercept only the final handoff:
  // a web link reaches the default browser once, a file path never does.
  await electron.evaluate(({ shell, dialog }) => {
    globalThis.external = []
    shell.openExternal = async (url) => {
      globalThis.external.push(url)
    }
    dialog.showOpenDialog = async () => {
      throw Error('Windows browser picker should not run on macOS')
    }
  })
  const web = 'https://example.invalid/test?x=1'
  assert.deepEqual(
    await page.evaluate(async (url) => {
      const { info } = await window.deck.boot()
      return [
        info.clientCaption,
        info.deckControls,
        info.browsers ?? null,
        await window.deck.capabilities.browser.pickBrowser(),
        await window.deck.link('file:///tmp/example'),
        await window.deck.link(url),
      ]
    }, web),
    [false, true, null, null, false, true],
  )
  assert.deepEqual(await electron.evaluate(() => globalThis.external), [web])
  console.log('Packaged TimelineDeck opened a test deck and validated link handling on macOS ' + boot.arch)
} finally {
  try {
    await electron?.close()
  } finally {
    await rm(profile, { force: true, recursive: true })
  }
}
