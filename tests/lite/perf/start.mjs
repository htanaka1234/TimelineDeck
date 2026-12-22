// Time from process launch to a usable fixed UI (T1) and to a visible tile (T2).
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const now = () => performance.timeOrigin + performance.now()

function measureElectron() {
  const { app, session } = require('electron')
  const fs = require('node:fs')
  app.getAppPath = () => process.cwd()
  const { state } = JSON.parse(process.env.START_FIXTURE)
  const html = fs.readFileSync(join(import.meta.dirname, 'account.html'), 'utf8')
  const frames = (test) => `new Promise(resolve => (function check() {
    if (document.visibilityState === 'visible' && ${test})
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
    else requestAnimationFrame(check)
  })())`
  app.whenReady().then(() => {
    session.fromPartition('persist:deck-' + state.profiles[0].id).protocol.handle('https', (request) =>
      new URL(request.url).host === 'x.com' && request.headers.get('accept')?.includes('text/html')
        ? new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
        : new Response('', { status: 404 }),
    )
  })
  const exposed = Number(process.env.START_EXPOSED)
  const tiles = new Promise((done) => {
    const times = []
    app.on('web-contents-created', (_, page) =>
      page.once('dom-ready', async () => {
        if (!page.getURL().startsWith('https://x.com/')) return
        // Tiles outside the window never become visible.
        await page.executeJavaScript(frames('document.body?.textContent.trim()'))
        times.push(now())
        if (times.length === exposed) done({ tile: times[0], last: times.at(-1) })
      }),
    )
  })
  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1280, 680)
    win.setAlwaysOnTop(true)
    win.show()
    win.webContents.once('dom-ready', async () => {
      await win.webContents.executeJavaScript(frames("document.querySelector('.app .col-title, .app .column-kind, .app aside')"))
      const shell = now()
      console.log(JSON.stringify({ type: 'start', input: shell, shell, ...(await tiles) }))
      app.quit()
    })
  })
  require('../../../dist/main.cjs')
}

async function run() {
  const { initialState, makeColumn, register } = await import('@timelinedeck/core/model')
  const option = (name) => process.argv.find((a) => a.startsWith('--' + name + '='))?.slice(name.length + 3)
  const lite = resolve(process.argv[2])
  const count = Number(option('count') ?? 15)
  const targets = { lite, plain: lite, electron: null }
  if (option('previous')) targets.previous = resolve(option('previous'))
  const profile = { id: randomUUID(), handle: 'bob', name: 'Bob', badge: 'B', color: '#336699' }
  const state = register(initialState(), profile)
  state.decks[0].columns = ['home', 'notifications', 'mentions', 'bookmarks'].map((kind) =>
    makeColumn(profile, kind, state.prefs.defaults),
  )
  const { ELECTRON_RUN_AS_NODE: unused, ...base } = process.env
  const dirs = []
  const place = async () => {
    const id = randomUUID()
    const dir = join(tmpdir(), 'TimelineDeck-Storage-' + id)
    dirs.push(dir)
    await mkdir(dir)
    return { id, dir }
  }
  const setups = {}
  for (const name of Object.keys(targets)) {
    setups[name] = await place()
    await writeFile(join(setups[name].dir, 'deck.json'), JSON.stringify(state))
    if (name !== 'electron')
      await writeFile(join(setups[name].dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
  }
  let exposed
  async function launch(name, extra = {}) {
    const { id, dir } = setups[name]
    const electron = name === 'electron'
    const start = now()
    const app = spawn(
      electron ? require('electron') : targets[name],
      electron
        ? [import.meta.filename, '--test-deck', '--user-data-dir=' + dir]
        : ['--start-perf', ...(name === 'plain' ? ['--no-start-view'] : [])],
      {
        env: { ...base, LITE_STORAGE_RUN: id, ...(electron ? { START_FIXTURE: JSON.stringify({ state }), START_EXPOSED: exposed } : {}), ...extra },
        stdio: ['ignore', 'pipe', electron ? 'ignore' : 'inherit'],
        timeout: 20000,
      },
    )
    let text = ''
    app.stdout.on('data', (data) => (text += data))
    const [code] = await once(app, 'close')
    assert.equal(code, 0, name + ': ' + text)
    const row = JSON.parse(text.split(/\r?\n/).find((line) => line.includes('"type":"start"')) ?? assert.fail(text))
    if (name !== 'demo') assert.ok(row.tile > 0, name + ' has no tile')
    exposed ??= row.exposed
    return {
      target: name, ui: row.input - start, shell: row.shell - start, tile: row.tile - start, last: row.last - start, exposed: row.exposed,
      native: row.native, replayed: row.replayed, stages: row.stages,
    }
  }
  const p = (values, q) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * q) - 1]
  try {
    const names = option('only')?.split(',') ?? Object.keys(targets)
    const rows = []
    for (let i = 0; i <= count; i++) {
      for (let k = 0; k < names.length; k++) {
        const row = { trial: i, ...(await launch(names[(i + k) % names.length])) }
        if (!i) continue
        assert.equal(!!row.native, row.target === 'lite', 'Unexpected start path in ' + row.target)
        rows.push(row)
        console.log(JSON.stringify(row))
      }
    }
    if (!process.argv.includes('--skip-checks')) {
    // A click made before the shell exists must still open its panel.
    const clicked = await launch('lite', { LITE_START_CLICK: 'search' })
    assert.ok(clicked.native && clicked.replayed.length > 2)
    // Any difference in the settings must select the ordinary launch.
    state.decks[0].title = '変更後'
    await writeFile(join(setups.lite.dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
    assert.equal((await launch('lite')).native, false)
    assert.equal((await launch('lite')).native, true)
    // So must a damaged picture.
    const file = join(setups.lite.dir, 'start.bin')
    const saved = await readFile(file)
    await writeFile(file, saved.subarray(0, saved.length >> 1))
    assert.equal((await launch('lite')).native, false)
    // The demo has no settings file, and separate folders open tiles after the shell's controller.
    for (const name of ['demo', 'split']) {
      targets[name] = lite
      setups[name] = await place()
      const { dir } = setups[name]
      const storage = { profile: join(dir, '画面'), session: join(dir, 'セッション') }
      if (name === 'split')
        await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, storage, retired: [], cleanup: [] }))
      assert.equal((await launch(name)).native, false)
      assert.equal((await launch(name)).native, true)
    }
    console.log(JSON.stringify({ type: 'verified', replayed: clicked.replayed }))
    }
    for (const name of names) {
      const own = rows.filter((r) => r.target === name)
      const cell = (key) => p(own.map((r) => r[key]), 0.5).toFixed(0) + ' / ' + p(own.map((r) => r[key]), 0.95).toFixed(0)
      console.log(`${name.padEnd(9)} ui ${cell('ui')}  shell ${cell('shell')}  tile ${cell('tile')}  last ${cell('last')}  n=${own.length}`)
    }
  } finally {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

if (process.versions.electron) measureElectron()
else await run()
