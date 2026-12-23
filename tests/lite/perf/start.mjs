// T1 = usable fixed UI (ui). T2 = all four visible frames (last). tile is the first frame.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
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
    if (require('electron').powerMonitor.getSystemIdleState(60) === 'locked') {
      console.log('Windows desktop locked. Unlock before measuring visible frames.')
      return app.exit(2)
    }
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
  const priority = process.argv.includes('--priority')
  const cold = process.argv.includes('--cold')
  assert.ok(!(priority && cold), 'Choose one initial layout condition')
  let layout
  const compareScripts = process.argv.includes('--compare-scripts')
  const comparePreparation = process.argv.includes('--compare-preparation')
  const holdFirst = process.argv.includes('--hold-first')
  assert.ok(!(compareScripts && comparePreparation), 'Compare one change at a time')
  if (compareScripts || comparePreparation) {
    assert.ok(!option('previous'), 'Use the same executable for both script variants')
    targets.previous = lite
  }
  for (const name of ['previous', 'legacy']) if (option(name)) targets[name] = resolve(option(name))
  const profile = { id: randomUUID(), handle: 'bob', name: 'Bob', badge: 'B', color: '#336699' }
  const state = register(initialState(), profile)
  state.prefs.pinToolbar = false
  state.decks[0].pinSidebar = false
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
  async function prepare(name) {
    setups[name] = await place()
    if (layout && name === 'lite') await writeFile(join(setups[name].dir, 'startup-layout.bin'), layout)
    await writeFile(join(setups[name].dir, 'deck.json'), JSON.stringify(state))
    if (name !== 'electron')
      await writeFile(join(setups[name].dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
  }
  function checkTiles(row) {
    assert.equal(row.exposed, 4)
    if (holdFirst) {
      assert.ok(row.stages.firstReleased - row.stages.guest1Resource >= 140)
      assert.ok(row.stages.guest1Hello >= row.stages.firstReleased)
      const deadline = row.stages.guest2Queued + 250
      for (let i = 2; i <= 4; i++) {
        const stage = (key) => row.stages['guest' + i + key]
        if (row.target === 'lite') assert.ok(stage('Request') < row.stages.firstReleased, 'prepare ' + i)
        else assert.ok(stage('Request') >= Math.min(deadline, row.stages.guest1Hello), 'defer ' + i)
        assert.ok(stage('Navigate') >= Math.min(deadline, row.stages.guest1Hello), 'lead navigation priority ' + i)
        if (row.stages.guest1Hello < deadline)
          assert.ok(stage('Frame') >= row.stages.guest1Frame, 'lead paint priority ' + i)
      }
    }
    for (let i = 1; i <= 4; i++) {
      const stage = (key) => row.stages['guest' + i + key]
      if (compareScripts)
        assert.equal(Number.isFinite(stage('Light')), row.target === 'lite' && i > 1, 'registration variant ' + i)
      assert.ok(stage('Controller') >= stage('Request') && stage('Navigate') >= stage('Installed'), 'controller ' + i)
      assert.ok(stage('Resource') >= stage('Navigate') && stage('Hello') >= stage('Resource'), 'document ' + i)
      assert.ok(stage('Ready') >= stage('Hello') && stage('Frame') >= stage('Ready'), 'visible frame ' + i)
    }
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
        : [
            '--start-perf',
            ...(priority || cold ? ['--priority'] : []),
            ...(extra.LITE_STALL ? ['--stall-frame'] : []),
            ...(name === 'plain' ? ['--no-start-view'] : []),
            ...(compareScripts && name === 'previous' ? ['--full-guest'] : []),
            ...(compareScripts || (comparePreparation && name === 'previous') ? ['--defer-controllers'] : []),
            ...(holdFirst ? ['--hold-first'] : []),
          ],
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
    if (name === 'invalid') {
      assert.equal(row.tile, 0)
      assert.equal(row.stages.firstNavigate, undefined)
    } else if (name !== 'demo' && !extra.LITE_START_CLICK) {
      assert.ok(row.tile > 0, name + ' has no tile')
      if (name === 'lite' || name === 'split') {
        assert.equal(row.exposed, 4)
        assert.ok(row.stages.firstNavigate >= row.stages.firstController)
      }
    }
    if (['lite', 'demo', 'invalid', 'split'].includes(name)) {
      assert.ok(row.native, name + ' missing native controls')
      assert.ok(!(await readdir(dir)).includes('start.bin'))
    }
    exposed ??= row.exposed
    return {
      target: name, ui: row.input - start, shell: row.shell - start, tile: row.tile - start, last: row.last - start, exposed: row.exposed,
      native: row.native, replayed: row.replayed, stages: row.stages,
    }
  }
  const p = (values, q) => values.toSorted((a, b) => a - b)[Math.ceil(values.length * q) - 1]
  try {
    if (priority) {
      await prepare('lite')
      checkTiles(await launch('lite'))
      layout = await readFile(join(setups.lite.dir, 'startup-layout.bin'))
    }
    if (process.argv.includes('--probe-profiles')) {
      // Keep a populated browser folder for both account cases. Changing scope
      // creates a new WebView2 profile without changing the deck or its URLs.
      for (const name of ['existing', 'account']) targets[name] = lite
      for (const name of ['existing', 'account']) {
        await prepare(name)
        await launch(name)
      }
      const cases = ['lite', 'existing', 'account']
      for (let trial = 1; trial <= count; trial++) {
        for (const name of cases) {
          if (name === 'lite') await prepare(name)
          if (name === 'account')
            await writeFile(join(setups[name].dir, 'accounts.json'),
              JSON.stringify({ state, scope: randomUUID(), retired: [], cleanup: [] }))
          const row = await launch(name)
          checkTiles(row)
          console.log(JSON.stringify({ trial, scenario: name === 'lite' ? 'fresh' : name, ...row }))
        }
        cases.push(cases.shift())
      }
      return
    }
    const names = option('only')?.split(',') ?? Object.keys(targets)
    if (holdFirst) assert.ok(comparePreparation && names.every((name) => ['lite', 'previous'].includes(name)))
    const rows = []
    const fresh = Number(option('fresh') ?? 1)
    assert.ok(Number.isInteger(fresh) && fresh > 0)
    for (let i = 1 - fresh; i <= count; i++) {
      for (let k = 0; k < names.length; k++) {
        const name = names[(i + fresh - 1 + k) % names.length]
        if (i <= 0) await prepare(name)
        const row = { trial: i, ...(await launch(name)) }
        if (cold && name === 'lite' && i <= 0) assert.equal(row.stages.fourVisible, undefined)
        if ((priority || (cold && i > 0)) && name === 'lite') {
          const s = row.stages
          assert.ok(s.shellRequest >= s.fourVisible && s.layoutChecked >= s.controller, JSON.stringify(s))
          for (let i = 1; i <= 4; i++) assert.ok(s['guest' + i + 'Frame'] <= s.fourVisible)
        }
        if (name === 'lite' || ((compareScripts || comparePreparation) && name === 'previous')) checkTiles(row)
        if (name === 'plain' || name === 'electron') assert.ok(!row.native)
        rows.push(row)
        console.log(JSON.stringify(i <= 0 ? { type: 'first-launch', ...row } : row))
      }
    }
    if (names.includes('lite') && !process.argv.includes('--skip-checks')) {
      if (priority) {
        const stalled = await launch('lite', { LITE_STALL: '1' })
        assert.equal(stalled.stages.fourVisible, undefined)
        assert.ok(stalled.stages.shellRequest >= 1450 && stalled.stages.layoutChecked >= stalled.stages.controller)
        await writeFile(join(setups.lite.dir, 'startup-layout.bin'), 'damaged')
        const recovered = await launch('lite')
        assert.ok(recovered.stages.layoutError < recovered.stages.shellRequest)
      }
      // A click made before the shell exists must still open its panel.
      const clicked = await launch('lite', { LITE_START_CLICK: 'search' })
      assert.ok(clicked.replayed.length > 2)
      await prepare('lite')
      const first = await launch('lite', { LITE_START_CLICK: 'search' })
      assert.ok(first.replayed === clicked.replayed)
      for (const action of ['caption', 'focus', 'compose', 'submit', 'pin']) {
        await prepare('lite')
        const result = await launch('lite', { LITE_START_CLICK: action })
        assert.ok(result.replayed === action)
      }
      await launch('lite')
      // Settings changes must not require a saved picture.
      state.decks[0].title = '変更後'
      await writeFile(join(setups.lite.dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
      const changed = await launch('lite')
      if (priority) assert.ok(changed.stages.layoutMiss < changed.stages.shellRequest)
      // A plausible first column must not navigate if the full settings fail validation.
      targets.invalid = lite
      setups.invalid = await place()
      if (layout) await writeFile(join(setups.invalid.dir, 'startup-layout.bin'), layout)
      const invalid = structuredClone(state)
      invalid.prefs.theme = 'invalid'
      await writeFile(join(setups.invalid.dir, 'accounts.json'), JSON.stringify({ state: invalid, retired: [], cleanup: [] }))
      await launch('invalid')
      // The demo has no settings file, and separate folders open tiles after the shell's controller.
      for (const name of ['demo', 'split']) {
        targets[name] = lite
        setups[name] = await place()
        const { dir } = setups[name]
        const storage = { profile: join(dir, '画面'), session: join(dir, 'セッション') }
        if (name === 'split')
          await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, storage, retired: [], cleanup: [] }))
        await launch(name)
        await launch(name)
      }
      console.log(JSON.stringify({ type: 'verified', replayed: clicked.replayed }))
    }
    for (const name of names) for (const initial of [true, false]) {
      const own = rows.filter((r) => r.target === name && (r.trial <= 0) === initial)
      if (!own.length) continue
      const cell = (key) => p(own.map((r) => r[key]), 0.5).toFixed(0) + ' / ' + p(own.map((r) => r[key]), 0.95).toFixed(0)
      console.log(`${initial ? 'fresh' : 'reuse'} ${name.padEnd(9)} ui ${cell('ui')}  shell ${cell('shell')}  tile ${cell('tile')}  last ${cell('last')}  n=${own.length}`)
    }
  } finally {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

if (process.versions.electron) measureElectron()
else await run()
