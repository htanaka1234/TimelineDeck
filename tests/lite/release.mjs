import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { _electron } from 'playwright-core'
import { initialState, register } from '@timelinedeck/core/model'
import scripts from '../../apps/lite/scripts.json' with { type: 'json' }

const exec = promisify(execFile)
const run = randomUUID().replaceAll('-', '')
const root = await mkdtemp(join(tmpdir(), 'Lite-release-'))
const folder = join(tmpdir(), 'TD-' + run)
const original = join(root, 'Lite 旧版')
const electron = join(root, 'Electron')
const arch = process.arch
const next = join(root, 'TimelineDeck-Air-0.1.1-win-' + arch)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const hash = async (file) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
const clean = (dir) => rm(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 200 })
await mkdir(folder)
let app
try {
  for (const [stage, version] of [
    ['base', '0.1.0'],
    ['next', '0.1.1'],
  ]) {
    const dir = resolve('out/lite', stage)
    const feed = join(dir, 'air-' + arch + '.json')
    const metadata = JSON.parse(await readFile(feed, 'utf8'))
    const file = join(dir, `TimelineDeck-Air-${version}-win-${arch}.zip`)
    assert.equal(metadata.product, 'TimelineDeck.Air')
    assert.equal(metadata.version, version)
    assert.equal(metadata.arch, arch)
    assert.equal(metadata.sha256, await hash(file))
    if (stage === 'base') {
      await exec(
        'pwsh',
        ['-NoProfile', '-Command', '[IO.Compression.ZipFile]::ExtractToDirectory($env:LITE_ZIP,$env:LITE_DEST)'],
        { env: { ...env, LITE_ZIP: file, LITE_DEST: original } },
      )
      const product = JSON.parse(await readFile(join(original, 'air-product.json'), 'utf8'))
      assert.equal(product.feed, undefined)
      assert.equal(product.launcher, 'Air.exe')
      for (const name of Object.keys(scripts))
        assert.ok((await readFile(join(original, 'dist', name + '.js'))).length, name)
    } else {
      await copyFile(file, join(folder, 'release.zip'))
      await copyFile(feed, join(folder, 'release.json'))
      const name = `TimelineDeck-Air-${version}-win-${arch}.zip`
      const asset = {
        name,
        browser_download_url: `https://github.com/htanaka1234/TimelineDeck/releases/download/v${version}/${name}`,
        size: metadata.size,
        digest: 'sha256:' + metadata.sha256,
      }
      const releases = [{ tag_name: 'v' + version, prerelease: false, draft: false, assets: [asset] }]
      await writeFile(join(folder, 'releases.json'), JSON.stringify(releases))
    }
  }
  // An incomplete extraction exercises diagnostics without removing shared runtimes.
  const incomplete = join(root, 'missing')
  await mkdir(incomplete)
  await copyFile(join(original, 'Diagnose-Air.cmd'), join(incomplete, 'Diagnose-Air.cmd'))
  const failure = exec('cmd.exe', ['/d', '/c', 'Diagnose-Air.cmd'], { cwd: incomplete, timeout: 10000 })
  failure.child.stdin.end('\r\n')
  await assert.rejects(failure, (error) => {
    assert.ok(error.code && !error.killed)
    assert.match(error.stdout, /Windows App Runtime 1\.8/)
    assert.match(error.stdout, /Microsoft Edge WebView2 Evergreen Runtime/)
    return true
  })
  console.log('Air recovery instructions verified')
  await mkdir(electron)
  const state = initialState()
  state.decks[0].columns = []
  const settings = join(electron, 'deck.json')
  await writeFile(settings, JSON.stringify(state))
  app = await _electron.launch({ args: ['.', '--test-deck', '--user-data-dir=' + electron], env })
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await (await app.browserWindow(page)).evaluate((window) => window.hide())
  const before = await hash(settings)
  const exe = join(original, 'Air.exe')
  const oldHash = await hash(exe)
  async function verify(...args) {
    const { stdout } = await exec(exe, ['--verify-accounts', '--verify-release', ...args], {
      env: { ...env, LITE_ACCOUNT_RUN: run },
      timeout: 90000,
    })
    process.stdout.write(stdout)
    return stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line))
  }
  const managed = await verify('--package-test')
  assert.deepEqual(managed.filter((r) => r.type.startsWith('package-')), [
    { type: 'package-cancelled' },
    { type: 'package-start', arguments: 'upgrade --id LocalTest.TimelineDeckLite --exact' },
  ])
  const staged = await verify('--feed-test')
  assert.deepEqual(staged.filter((r) => r.type.startsWith('feed-')).map((r) => r.type), ['feed-failed', 'feed-ready'])
  assert.equal(staged.find((r) => r.type === 'updated')?.version, '0.1.1')
  await clean(next)
  const profile = { id: randomUUID(), name: 'Alice', handle: 'alice', color: '#287899', badge: 'A' }
  const air = register(initialState(), profile)
  air.decks[0].title = '更新前のデッキ'
  const accounts = join(folder, 'accounts.json')
  await writeFile(accounts, JSON.stringify({ state: air, retired: [], cleanup: [] }))
  const automatic = await verify('--auto-update-test')
  assert.equal(automatic.find((r) => r.type === 'auto-ready')?.version, '0.1.0')
  assert.equal(automatic.find((r) => r.type === 'updated')?.version, '0.1.1')
  assert.equal(await hash(exe), oldHash)
  const restored = JSON.parse(await readFile(accounts, 'utf8')).state
  assert.equal(restored.profiles[0].id, profile.id)
  assert.equal(restored.decks[0].title, air.decks[0].title)
  await clean(next)
  const rows = await verify()
  assert.ok(rows.some((row) => row.type === 'help'))
  assert.ok(rows.some((row) => row.type === 'update-cancelled' && row.version === '0.1.0'))
  const updated = rows.find((row) => row.type === 'updated')
  assert.equal(updated.version, '0.1.1')
  assert.equal(resolve(updated.path), next)
  assert.equal(await hash(exe), oldHash)
  assert.notEqual(await hash(join(next, 'Air.exe')), oldHash)
  await clean(original)
  await clean(next)
  assert.equal(await hash(settings), before)
  assert.ok(await page.locator('.app').count())
  console.log('Portable update, coexistence and Air-only removal passed')
} finally {
  try {
    await app?.close()
  } finally {
    await clean(folder)
    await clean(root)
  }
}
