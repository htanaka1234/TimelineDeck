import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const require = createRequire(import.meta.url)
const title = '復元したホーム'

function measureElectron() {
  const { app } = require('electron')
  app.getAppPath = () => process.cwd()
  const file = join(app.getPath('userData'), 'deck.json')
  // Observe the app's actual read without adding measurement code to the shipped host.
  const read = fs.readFileSync
  let start
  const stages = {}
  fs.readFileSync = function (path, ...args) {
    if (path === file) {
      fs.readFileSync = read
      start = performance.now()
    }
    return read(path, ...args)
  }
  app.once('browser-window-created', (_, win) => {
    stages.window = performance.now() - start
    win.setContentSize(1280, 680)
    win.setAlwaysOnTop(true)
    win.show()
    win.webContents.once('did-finish-load', async () => {
      assert.ok(start)
      stages.document = performance.now() - start
      await win.webContents.executeJavaScript(`new Promise(resolve => {
        requestAnimationFrame(function check() {
          if (document.visibilityState === 'visible' &&
              document.querySelector('.col-title')?.textContent === '${title}')
            requestAnimationFrame(() => resolve(true))
          else requestAnimationFrame(check)
        })
      })`)
      const ms = performance.now() - start
      console.log(JSON.stringify({ type: 'storage-paint', ms, stages }))
      app.quit()
    })
  })
  require('../../../dist/main.cjs')
}

async function run() {
  const { initialState } = await import('@timelinedeck/core/model')
  const count = Number(process.argv.find((a) => a.startsWith('--count='))?.slice(8) ?? 50)
  assert.ok(Number.isSafeInteger(count) && count > 0)
  const lite = process.argv.indexOf('--lite')
  const targets = lite >= 0 ? ['electron', 'lite'] : ['electron']
  const id = randomUUID()
  const dir = join(tmpdir(), 'TimelineDeck-Storage-' + id)
  const state = initialState()
  state.decks[0].title = '復元したデッキ'
  state.decks[0].columns[0].title = title
  state.searches = ['https://x.com/search?q=lite']
  const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
  const electron = join(dir, 'electron')
  const args = [import.meta.filename, '--test-deck', '--user-data-dir=' + electron]
  await mkdir(dir)
  try {
    await mkdir(electron)
    await writeFile(join(electron, 'deck.json'), JSON.stringify(state))
    if (lite >= 0) {
      env.LITE_STORAGE_RUN = id
      await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
    }
    const results = { electron: [], lite: [] }
    for (let i = 0; i <= count; i++) {
      for (const target of i % 2 ? targets : targets.toReversed()) {
        const cmd = target === 'lite' ? resolve(process.argv[lite + 1]) : require('electron')
        const options = target === 'lite' ? ['--storage-perf'] : args
        if (target === 'lite' && process.argv.includes('--trace')) options.push('--trace')
        const { stdout } = await promisify(execFile)(cmd, options, { env, timeout: 15000 })
        const line = stdout.split(/\r?\n/).find((s) => s.includes('"storage-paint"'))
        assert.ok(line, stdout)
        const { ms, stages } = JSON.parse(line)
        if (process.argv.includes('--trace')) {
          const ready = stdout.split(/\r?\n/).find((s) => s.includes('"ready"'))
          const timing = stages ?? JSON.parse(ready).stages
          console.log(JSON.stringify({ target, trial: i, ms, stages: timing }))
        }
        assert.ok(Number.isFinite(ms) && ms > 0)
        if (i) results[target].push(ms)
      }
    }
    for (const target of targets) {
      const samples = results[target]
      const p95 = samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]
      console.log(JSON.stringify({ target, samples, p95 }))
    }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

if (process.versions.electron) measureElectron()
else await run()
