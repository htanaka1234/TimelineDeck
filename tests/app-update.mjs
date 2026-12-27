import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { initialState } from '@timelinedeck/core/model'
import { panelWindow, paintHiddenWindow } from './windows.mjs'

const dir = await mkdtemp(path.resolve('.test-app-update-'))
const portable = process.argv.includes('--zip')
const { version } = JSON.parse(await readFile('package.json'))
const local = (file) => path.join(dir, file)
let app
try {
  const state = initialState()
  state.decks[0].title = '更新前のデッキ'
  await writeFile(local('deck.json'), JSON.stringify(state))
  await writeFile(local('package.json'), JSON.stringify({ repository: { url: 'https://github.com/owner/app' } }))
  await mkdir(local('Program Files'))
  if (portable) await mkdir(local('Downloads'))
  else await writeFile(local('Program Files/unins000.exe'), '')
  const arch = process.arch
  await copyFile(`node_modules/@koromix/koffi-win32-${arch}/win32_${arch}/koffi.node`, local('koffi.node'))
  await copyFile(`node_modules/.cache/timelinedeck/${arch}/window.dll`, local('window.dll'))
  const { ELECTRON_RUN_AS_NODE, ...env } = process.env
  const args = ['tests/app-update.cjs', ...(portable ? ['--zip'] : [])]
  app = await _electron.launch({ args, env: { ...env, DECK_UPDATE_TEST: dir } })
  const page = await app.firstWindow()
  await page.waitForSelector('.app', { timeout: 8000 })
  await paintHiddenWindow(app, page)
  const notice = page.getByRole('button', { name: 'アプリの更新を表示' })
  await notice.waitFor({ timeout: 30000 })
  await app.evaluate(() => global.tick())
  assert.equal(await app.evaluate(() => global.checks), 1)
  await notice.click()
  const settings = await panelWindow(app, 'settings')
  const restart = settings.getByRole('button', { name: '更新して再起動' })
  await restart.waitFor({ timeout: 5000 })
  assert.ok((await settings.locator('.settings-body [role=status]').innerText()).includes(version))
  const setup = local('updates/TimelineDeck-Setup.exe')
  if (!portable) {
    assert.equal(await readFile(setup, 'utf8'), 'local test installer')
    await writeFile(setup, 'modified')
    await restart.click()
    await settings.getByRole('button', { name: '再試行' }).click({ timeout: 5000 })
    await restart.waitFor({ timeout: 5000 })
    assert.equal(await app.evaluate(() => global.checks), 2)
  }
  await assert.rejects(readFile(local('launch.json')), { code: 'ENOENT' })
  const closed = app.waitForEvent('close', { timeout: 60000 })
  await restart.click().catch((error) => {
    if (!error.message.includes('closed')) throw error
  })
  const retry = settings.getByRole('button', { name: '再試行' })
  await Promise.race([
    closed,
    retry.waitFor({ timeout: 60000 }).then(
      () => {
        throw Error('Failed to apply downloaded update')
      },
      () => closed,
    ),
  ])
  app = undefined
  const launch = JSON.parse(await readFile(local('launch.json')))
  if (portable) {
    assert.ok(launch.exe.startsWith(local('Downloads') + path.sep))
    app = await _electron.launch({
      executablePath: launch.exe,
      args: ['--test-deck', '--user-data-dir=' + dir],
      env,
    })
    const updated = await app.firstWindow()
    await updated.waitForSelector('.app')
    const boot = await updated.evaluate(() => window.deck.boot())
    assert.equal(boot.info.version, version)
    assert.equal(boot.state.decks[0].title, state.decks[0].title)
    console.log('Updated ZIP opened the original deck in', version)
  } else {
    assert.equal(launch.exe, setup)
    assert.ok(launch.args.includes('/DIR=' + local('Program Files')))
    console.log(
      'Automatic download, sidebar, late-opened Settings, checksum retry and explicit installer launch passed',
    )
  }
} finally {
  await app?.close()
  await rm(dir, { recursive: true, maxRetries: 10, retryDelay: 200 })
}
