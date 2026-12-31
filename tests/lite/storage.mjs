import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { _electron } from 'playwright-core'
import { defaults, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { paintHiddenWindow } from '../windows.mjs'

const lite = process.argv[2]
assert.ok(lite, 'Expected Air.exe')
const id = randomUUID()
// Windows runners can give Node an 8.3 alias while .NET expands the same path.
const temp = await realpath(tmpdir())
const dir = join(temp, 'TimelineDeck-Storage-' + id)
const electron = join(dir, 'electron')
const source = join(electron, 'deck.json')
const config = join(dir, 'accounts.json')
const hash = async () => createHash('sha256').update(await readFile(source)).digest('hex')
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
async function run(phase, ...options) {
  const { stdout } = await promisify(execFile)(lite, ['--verify-storage', ...options], {
    env: { ...env, TMP: temp, TEMP: temp, LITE_STORAGE_RUN: id, LITE_STORAGE_PHASE: phase },
    timeout: 60000,
  })
  process.stdout.write(stdout)
  return stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line))
}

await mkdir(dir)
let app
try {
  await mkdir(electron)
  const original = JSON.stringify({ state: initialState(), retired: [], cleanup: [] })
  const imported = initialState()
  const deck = imported.decks[0]
  deck.title = '復元したデッキ'
  deck.columns[0].title = '復元したホーム'
  deck.columns.splice(1, 0, ...deck.columns.splice(2, 1))
  deck.columns[1].title = '復元した検索'
  imported.searches = ['https://x.com/search?q=lite']
  await writeFile(source, JSON.stringify({
    ...imported,
    storage: { profile: join(electron, 'プロファイル'), session: join(electron, 'セッション') },
  }))
  const before = await hash()
  const isolated = await run('isolated', '--data-dir=' + dir)
  assert.ok(isolated.some((row) => row.type === 'isolated-first-login'))
  // Opening the login dialog persists the pending account for cleanup.
  const fresh = JSON.parse(await readFile(config, 'utf8'))
  assert.deepEqual(fresh.state.searches, [])
  assert.notEqual(fresh.state.decks[0].title, deck.title)
  await rename(config, join(dir, 'isolated.json'))
  assert.ok((await run('electron-first')).some((row) => row.type === 'electron-imported'))
  const inherited = JSON.parse(await readFile(config, 'utf8'))
  assert.deepEqual(inherited.state, imported)
  assert.deepEqual(inherited.storage, { profile: dir, session: dir })
  await writeFile(config, original)
  await run('demo')
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'demo.json'), 'utf8')), JSON.parse(original).state)
  assert.equal(await readFile(config, 'utf8'), original)
  await writeFile(join(dir, 'first.json'), JSON.stringify(initialState()))
  await writeFile(join(dir, 'invalid.json'), '{')
  await writeFile(join(dir, 'bad-state.json'), '{}')
  await writeFile(join(dir, 'large.json'), ' '.repeat(16 * 1024 * 1024 + 1))
  app = await _electron.launch({ args: ['.', '--test-deck', '--user-data-dir=' + electron], env })
  await paintHiddenWindow(app, await app.firstWindow(), '.col-title')
  await run('restore')
  const backup = (await readdir(dir)).find((name) => name.endsWith('.bak'))
  assert.ok(backup)
  assert.equal(await readFile(join(dir, backup), 'utf8'), original)
  const saved = JSON.parse(await readFile(config, 'utf8'))
  assert.deepEqual(saved.state, imported)
  assert.deepEqual(saved.storage, { profile: join(dir, '画面'), session: join(dir, 'セッション') })
  assert.ok((await run('inspect')).some((row) => row.type === 'storage-verified'))
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'export.json'), 'utf8')), imported)
  assert.equal(await hash(), before)
  await app.close()
  app = undefined
  assert.equal(await hash(), before)
  console.log('Original Electron settings unchanged:', before)
  await writeFile(config, original)
  assert.ok((await run('original')).some((row) => row.type === 'session-preserved'))
  let legacy = initialState()
  for (const handle of ['alice', 'bob']) {
    legacy = register(legacy, { id: randomUUID(), name: handle, handle, color: '#287899', badge: handle[0] })
  }
  for (const p of legacy.profiles) delete p.searches
  legacy.searches = imported.searches
  const home = makeColumn(legacy.profiles[0], 'home', { ...defaults, refreshSeconds: 0 })
  home.title = '復元したホーム'
  legacy.decks[0].columns.push(home)
  await writeFile(join(dir, 'legacy.json'), JSON.stringify(legacy))
  const restart = await run('legacy')
  const beforeRestart = restart.find((row) => row.type === 'handoff')
  assert.ok(beforeRestart?.browser > 0)
  assert.equal(restart.find((row) => row.type === 'migrated')?.browser, beforeRestart.browser)
  for (let i = 0; i < 2; i++) assert.ok((await run('migrated')).some((row) => row.type === 'migrated'))
  for (const broken of ['{', JSON.stringify({ ...saved, state: { ...saved.state, active: 'missing' } })]) {
    await writeFile(config, broken)
    const recovered = (await run('broken')).find((row) => row.type === 'recovered')
    assert.equal(await readFile(join(dir, recovered.backup), 'utf8'), broken)
  }
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
