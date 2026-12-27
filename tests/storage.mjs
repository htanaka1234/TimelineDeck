import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { closePanel, paintHiddenWindow, panelClick, panelWindow, steadySwitch } from './windows.mjs'
import path from 'node:path'
import { mkdtemp, mkdir, writeFile, readFile, readdir, lstat } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import { initialState } from '@timelinedeck/core/model'

const root = await mkdtemp(path.resolve('.test-storage-'))
const config = path.join(root, '固定')
const file = path.join(config, 'deck.json')
const profile = path.join(root, 'My プロファイル')
const sessionDir = path.join(root, 'セッション')
const source = path.join(root, 'backup.json')
const exported = path.join(root, 'export.json')
const installation =
  process.argv[2] === '--mac-install'
    ? await (await import('./mac-install.mjs')).installMacPreview(root)
    : undefined
const executablePath =
  installation?.executablePath ?? (process.argv[2] ? path.resolve(process.argv[2]) : undefined)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
console.log('Profile:', root)
await mkdir(config)
const original = JSON.stringify(initialState())
await writeFile(file, original)
const imported = initialState()
imported.decks[0].title = '復元したデッキ'
imported.decks[0].columns[0].title = '復元したホーム'
await writeFile(source, JSON.stringify({ ...imported, storage: { profile, session: sessionDir } }))
const load = async (name) => JSON.parse(await readFile(name, 'utf8'))
async function run(setup, test) {
  const args = [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + config]
  if (setup) args.push('--setup-storage')
  const app = await _electron.launch({ args, executablePath, env, timeout: 30000 })
  try {
    assert.equal(await app.evaluate(({ app }) => app.getVersion()), (await load('package.json')).version)
    if (process.argv[3]) assert.equal(await app.evaluate(() => process.arch), process.argv[3])
    const page = await app.firstWindow({ timeout: 15000 })
    await paintHiddenWindow(app, page, '.app, .setup-window')
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    const snapshot = async (name, target = page) => {
      const win = await app.browserWindow(target)
      const image = await win.evaluate(async ({ webContents: wc }) => {
        wc.invalidate()
        await wc.executeJavaScript(
          'new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))',
        )
        return (await wc.capturePage()).toDataURL()
      })
      await writeFile(path.join(root, name + '.png'), Buffer.from(image.split(',')[1], 'base64'))
    }
    await test({ app, page, click, snapshot })
  } finally {
    await app.close().catch(() => {})
  }
}

if (installation) {
  const bundle = path.resolve(executablePath, '../../..')
  const rootData = path.join(bundle, 'data')
  const resourceData = path.join(bundle, 'Contents', 'Resources', 'data')
  const cliData = path.join(bundle, 'denied-cli-storage')
  const rejected = spawnSync(executablePath, ['--test-deck', '--user-data-dir=' + cliData], {
    env,
    encoding: 'utf8',
    timeout: 15000,
  })
  assert.ifError(rejected.error)
  assert.equal(rejected.status, 1, rejected.stderr)
  assert.match(rejected.stderr, /Choose a data directory outside the application bundle/)
  // Electron can create the CLI directory before any app JavaScript runs.
  // TimelineDeck must exit before writing configuration or opening a session there.
  for (const entry of ['deck.json', 'Partitions', 'Cookies', 'Network', 'Preferences', 'SingletonLock']) {
    await assert.rejects(lstat(path.join(cliData, entry)), { code: 'ENOENT' })
  }
  const invalidSaved = JSON.stringify({ ...imported, storage: { profile: rootData, session: resourceData } })
  await writeFile(file, invalidSaved)
  await run(false, async ({ app, page }) => {
    await page.waitForSelector('.setup-window')
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), config)
    assert.equal(await readFile(file, 'utf8'), invalidSaved)
    await assert.rejects(lstat(rootData), { code: 'ENOENT' })
    await assert.rejects(lstat(resourceData), { code: 'ENOENT' })
  })
  await writeFile(file, original)
}

await run(true, async ({ app, page, click, snapshot }) => {
  await page.waitForSelector('.setup-window')
  assert.equal(await page.locator('#profile').inputValue(), config)
  assert.equal(await page.locator('#session').inputValue(), config)
  if (installation) {
    const bundle = path.resolve(executablePath, '../../..')
    for (const [profileInput, sessionInput] of [
      [path.join(bundle, 'data'), sessionDir],
      [profile, path.join(bundle, 'Contents', 'Resources', 'data')],
    ]) {
      const result = await page.evaluate(
        (paths) => window.deck.capabilities.storage.applyStorage(paths).catch(() => false),
        {
          profile: profileInput,
          session: sessionInput,
        },
      )
      assert.equal(result, false)
      assert.equal(await readFile(file, 'utf8'), original)
    }
    await assert.rejects(lstat(profile), { code: 'ENOENT' })
    await assert.rejects(lstat(sessionDir), { code: 'ENOENT' })
  }
  await page.locator('#profile').fill('relative')
  await click('保存して完了')
  await page.getByRole('alert').waitFor()
  assert.equal(await readFile(file, 'utf8'), original)
  const invalid = path.join(root, 'invalid.json')
  await writeFile(invalid, '{}')
  const tooLarge = path.join(root, 'large.json')
  await writeFile(tooLarge, original.padEnd(16 * 1024 * 1024 + 1))
  await app.evaluate(
    ({ dialog }, files) => {
      dialog.showOpenDialog = async () => {
        const file = files.shift()
        return file ? { canceled: false, filePaths: [file] } : { canceled: true, filePaths: [] }
      }
    },
    [source, null, tooLarge, source, invalid, file, source],
  )
  const pick = () => page.evaluate(() => window.deck.capabilities.storage.pickSettings())
  const first = await pick()
  assert.equal(first.file, 'backup.json')
  assert.equal(await pick(), null)
  assert.equal(await pick(), 'invalid')
  const apply = (restore) =>
    page.evaluate(({ storage, id }) => window.deck.capabilities.storage.applyStorage(storage, id), restore)
  assert.equal(await apply(first), false)
  const previous = await pick()
  assert.notEqual(previous.id, first.id)
  await click('設定ファイル（JSON）を選択')
  await page.getByText(/復元できません/).waitFor()
  assert.equal(await apply(previous), false)
  assert.equal(await readFile(file, 'utf8'), original)
  const replaced = await pick()
  assert.equal(replaced.file, 'deck.json')
  await click('設定ファイル（JSON）を選択')
  await page.getByText('backup.json').waitFor()
  assert.equal(await apply(replaced), false)
  assert.equal(await page.locator('#profile').inputValue(), profile)
  assert.equal(await page.locator('#session').inputValue(), sessionDir)
  await snapshot('restore')
  await Promise.all([app.waitForEvent('close'), click('復元して完了')])
})
assert.equal((await load(file)).decks[0].title, imported.decks[0].title)
const bak = (await readdir(config)).find((name) => name.endsWith('.bak'))
assert.equal(await readFile(path.join(config, bak), 'utf8'), original)
console.log('Invalid data rejected, settings restored with backup')

const partition = 'persist:deck-' + imported.decks[0].id
await run(false, async ({ app, page, click, snapshot }) => {
  await page.waitForSelector('.col-title')
  assert.equal(await page.locator('.col-title').first().textContent(), '復元したホーム')
  const paths = await app.evaluate(async ({ app, session }, partition) => {
    const s = session.fromPartition(partition)
    await s.cookies.set({
      url: 'https://example.invalid',
      name: 'test-deck',
      value: 'isolated',
      expirationDate: Date.now() / 1000 + 3600,
    })
    await s.cookies.flushStore()
    return [app.getPath('userData'), app.getPath('sessionData'), s.storagePath, app.getName()]
  }, partition)
  console.log('Storage:', paths)
  assert.equal(paths[0], profile)
  assert.equal(paths[1], sessionDir)
  assert.equal(path.dirname(path.dirname(paths[2])), sessionDir)
  await page.evaluate(async () => {
    const { demoPosts } = await window.deck.boot()
    const post = { ...demoPosts[0], id: 'local-only', body: '一時デモ投稿', bookmark: false }
    await window.deck.capabilities.demo.demo(post)
    await window.deck.capabilities.demo.demo(post, 'bookmark')
  })
  await page.getByText('一時デモ投稿', { exact: true }).first().waitFor()
  assert.equal(await page.evaluate(async () => (await window.deck.boot()).demoPosts[0].bookmark), true)
  await click('設定')
  const settings = await panelWindow(app, 'settings')
  await panelClick(app, 'リンクとダウンロード', 'settings')
  const downloads = await app.evaluate(({ app }) => app.getPath('downloads'))
  const custom = path.join(root, '画像')
  await mkdir(custom)
  await settings.getByText(downloads, { exact: true }).waitFor()
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
  })
  await panelClick(app, '保存先を変更', 'settings')
  assert.deepEqual(await page.evaluate(() => window.deck.capabilities.downloads.downloads('get')), {
    folder: downloads,
    system: true,
    ask: false,
  })
  await app.evaluate(({ dialog }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
  }, custom)
  await panelClick(app, '保存先を変更', 'settings')
  await settings.getByText(custom, { exact: true }).waitFor()
  await panelClick(app, 'システム既定に戻す', 'settings')
  await settings.getByText(downloads, { exact: true }).waitFor()
  await panelClick(app, '保存先を変更', 'settings')
  await settings.getByText(custom, { exact: true }).waitFor()
  await steadySwitch(settings, 'ダウンロードのたびに保存場所を選ぶ', true)
  await snapshot('downloads', settings)
  await panelClick(app, 'データ管理', 'settings')
  assert.equal(await settings.locator('.settings .path').textContent(), file)
  await app.evaluate(({ dialog, clipboard, shell }) => {
    dialog.showSaveDialog = async () => ({ canceled: true })
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] })
    globalThis.paths = []
    shell.openPath = async (file) => {
      globalThis.paths.push(file)
      return ''
    }
    shell.openExternal = async (url) => {
      globalThis.opened = url
    }
    clipboard.writeText = (text) => {
      globalThis.feedback = text
    }
  })
  const info = await page.evaluate(async () => {
    await window.deck.capabilities.desktop.tools('notices')
    await window.deck.capabilities.desktop.tools('folder')
    return (await window.deck.boot()).info
  })
  const notices = path.join(profile, 'notices.txt')
  assert.deepEqual(await app.evaluate(() => globalThis.paths), [notices, config])
  assert.match(await readFile(notices, 'utf8'), /TimelineDeck/)
  assert.equal(await page.evaluate(() => window.deck.capabilities.desktop.tools('feedback')), 'copied')
  const details = await app.evaluate(() => globalThis.feedback)
  assert.equal(
    details,
    `TimelineDeck ${info.version} • Electron ${info.runtime.version} • ${process.platform} ${info.arch}`,
  )
  if (info.repository) {
    const opened = new URL(await app.evaluate(() => globalThis.opened))
    assert.equal(opened.origin + opened.pathname, 'https://github.com/' + info.repository + '/issues/new')
    assert.equal(opened.searchParams.get('body'), details + '\n\n')
  } else assert.equal(await app.evaluate(() => globalThis.opened), undefined)
  assert.equal(await page.evaluate(() => window.deck.capabilities.storage.pickDirectory()), null)
  assert.equal(await page.evaluate(() => window.deck.capabilities.desktop.tools('export')), '')
  assert.equal((await readdir(root)).includes(path.basename(exported)), false)
  await app.evaluate(({ dialog }, output) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: output })
  }, exported)
  await panelClick(app, '設定をエクスポート（JSON）')
  await settings.getByText('設定を保存しました').waitFor()
  assert.deepEqual(await load(exported), await load(file))
  assert.equal((await readFile(exported, 'utf8')).includes('一時デモ投稿'), false)
  await panelClick(app, '保存先と設定の復元')
  const storage = await panelWindow(app, 'storage')
  await storage.locator('#profile').waitFor()
  await snapshot('storage', storage)
  await panelClick(app, 'キャンセル')
  await panelClick(app, '表示')
  await settings.locator('dialog select').first().selectOption('light')
  await closePanel(app, '閉じる')
})
assert.deepEqual((await load(exported)).storage, { profile, session: sessionDir })
assert.equal((await load(file)).prefs.theme, 'light')
assert.deepEqual((await load(file)).storage, { profile, session: sessionDir })
assert.equal((await readdir(profile)).includes('deck.json'), false)
await installation?.replace()
await run(false, async ({ app, page }) => {
  await page.waitForSelector('.app')
  assert.equal(await page.evaluate(async () => (await window.deck.boot()).state.prefs.theme), 'light')
  assert.deepEqual(await page.evaluate(() => window.deck.capabilities.downloads.downloads('get')), {
    folder: path.join(root, '画像'),
    system: false,
    ask: true,
  })
  const value = await app.evaluate(async ({ session }, partition) => {
    const [item] = await session.fromPartition(partition).cookies.get({ name: 'test-deck' })
    return item?.value
  }, partition)
  assert.equal(value, 'isolated')
  assert.equal(
    await page.evaluate(async () => (await window.deck.boot()).demoPosts.some((p) => p.id === 'local-only')),
    false,
  )
})
console.log('Fixed settings, custom profile and session directories, export and session persistence passed')

const damaged = '{"decks":'
await writeFile(file, damaged)
await run(false, async ({ page }) => {
  await page.waitForSelector('.app')
  const { warning, state } = await page.evaluate(() => window.deck.boot())
  assert.match(warning, /^deck\.json\.\d+\.bak$/)
  await page.getByText(warning).waitFor()
  assert.equal(await readFile(path.join(config, warning), 'utf8'), damaged)
  assert.equal(state.profiles.length, 0)
  assert.ok(state.decks[0].columns.length && state.decks[0].columns.every((column) => column.profile === 'demo'))
})
console.log('Unreadable settings were backed up before starting in demo mode')

if (installation) {
  const before = await readFile(file, 'utf8')
  await installation.remove()
  assert.equal(await readFile(file, 'utf8'), before)
  assert.equal(await readFile(path.join(config, bak), 'utf8'), original)
  assert.deepEqual((await load(exported)).storage, { profile, session: sessionDir })
  console.log('Removing the temporary macOS installation preserved external settings and backups')
}
