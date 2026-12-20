const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { app, BrowserWindow, screen, session, webContents } = require('electron')
const { initialState, register, makeColumn, defaults, id, queryUrl } = require('@timelinedeck/core/model')
const { timeline } = require('./timeline-fixture.cjs')

const smoke = process.argv.includes('--smoke')
const external = process.argv.includes('--external')
const rounds = smoke ? 1 : 5
const duration = smoke ? 6000 : 60000
const trials = smoke ? 2 : 50
const log = (type, data) => console.log(JSON.stringify({ type, at: new Date().toISOString(), ...data }))
const profile = { id: id(), handle: 'perf', name: 'Test', badge: 'T', color: '#3388cc' }
const state = register(initialState(), profile)
state.prefs.idleMinutes = 0
state.prefs.widePostText = false
const dir = fs.mkdtempSync(path.resolve('.test-tile-perf-'))
fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify(initialState()))
app.setPath('userData', dir)
app.getAppPath = () => process.cwd()
const requests = new Map()
app.whenReady().then(() => {
  session.fromPartition('persist:deck-' + profile.id).protocol.handle('https', (request) => {
    const url = new URL(request.url)
    const q = url.searchParams.get('q')
    const starts = requests.get(q)
    if (url.hostname !== 'x.com' || !starts) return new Response('', { status: 404 })
    if (url.pathname === '/fixture/refresh' && request.method === 'GET') {
      starts.push(Number(request.headers.get('X-Fixture-Start')) || Date.now())
      return new Response('Update ' + starts.length)
    }
    return new Response(timeline(q), { headers: { 'Content-Type': 'text/html' } })
  })
})
require('../dist/main.cjs')

async function run() {
  const { until } = await import('./windows.mjs')
  const option = process.argv.find((arg) => arg.startsWith('--columns='))
  const sizes = option ? [Number(option.slice(10))] : [4, 24]
  assert.ok(
    sizes.every((n) => n === 4 || n === 24),
    'Use --columns=4 or --columns=24',
  )
  const display = screen.getPrimaryDisplay()
  log('environment', {
    pid: process.pid,
    os: os.type() + ' ' + os.release(),
    arch: process.arch,
    cpu: os.cpus()[0].model,
    electron: process.versions.electron,
    display: display.workArea,
    scale: display.scaleFactor,
    smoke,
    external,
    sizes,
    rounds,
    duration,
    trials,
  })
  const shell = () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html'))
  await until(shell, 'Deck did not start')
  const deck = shell()
  const area = display.workArea
  deck.unmaximize()
  deck.setBounds({ ...area, width: Math.min(area.width, 1280), height: Math.min(area.height, 680) })
  deck.setAlwaysOnTop(true)
  deck.show()
  await until(() => deck.webContents.executeJavaScript('!!document.querySelector(".app")'), 'Deck did not boot')
  for (const columns of sizes) {
    const { tiles, layout } = await prepare(deck, columns, until)
    await measure(deck, tiles, layout, until)
  }
}

async function prepare(deck, columns, until) {
  const shell = deck.webContents
  const tiles = []
  // Two single tiles, then stacks of up to four. Let flex distribute the
  // available width so even a laptop display can expose all 24 guests.
  for (let index = 0; index < columns; index++) {
    const q = columns + '-' + index
    const column = makeColumn(profile, 'url', { ...defaults, refreshSeconds: 120 }, queryUrl(q, true))
    const starts = []
    requests.set(q, starts)
    tiles.push({ column, starts, frozen: false })
  }
  for (let i = 2; i < columns; i += 4) {
    for (const t of tiles.slice(i, i + 4)) t.column.stack = tiles[i].column.id
  }
  state.decks[0].columns = tiles.map((t) => t.column)
  assert.ok(await shell.executeJavaScript('window.deck.capabilities.test.seed(' + JSON.stringify(state) + ')'))
  const reloaded = once(shell, 'did-finish-load')
  shell.reload()
  await reloaded
  await until(
    () => shell.executeJavaScript(`document.querySelectorAll('.column').length === ${columns}`),
    'Deck did not mount all columns',
  )
  const layout = (visible) =>
    shell.executeJavaScript(`
    document.querySelector('.surface').style.setProperty('--column-width', '${visible === 2 ? '51%' : '1px'}')
    document.querySelector('.surface').scrollLeft = 0
  `)
  await layout(columns)
  await until(
    () => {
      const guests = webContents.getAllWebContents()
      for (const t of tiles) {
        t.wc = guests.find((wc) => wc.getURL() === t.column.url && !wc.isLoading())
        if (!t.wc) return false
        t.host = deck.contentView.children.find((v) => v.children.some((child) => child.webContents === t.wc))
        if (!t.host) return false
      }
      return true
    },
    'Guest load timed out',
    60000,
  )
  await Promise.all(
    tiles.map(async (t) => {
      t.wc.on('console-message', ({ message }) => {
        if (message === 'freeze' || message === 'resume') t.frozen = message === 'freeze'
      })
      await t.wc.executeJavaScript(`
      for (const type of ['freeze', 'resume']) document.addEventListener(type, () => console.log(type))
    `)
    }),
  )
  return { tiles, layout }
}

async function measure(deck, tiles, layout, until) {
  const columns = tiles.length
  const exposed = (visible) => {
    const content = deck.getContentBounds()
    const area = screen.getPrimaryDisplay().workArea
    return tiles.every(({ host }, i) => {
      const { x, y, width: w, height: h } = host.getBounds()
      const left = Math.max(x, 0, area.x - content.x)
      const top = Math.max(y, 0, area.y - content.y)
      const right = Math.min(x + w, content.width, area.x + area.width - content.x)
      const bottom = Math.min(y + h, content.height, area.y + area.height - content.y)
      const shown = deck.isVisible() && host.getVisible() && left < right && top < bottom
      return i < visible ? shown : !shown
    })
  }
  const settled = (visible) => tiles.every((t, i) => (i < visible ? !t.frozen : t.frozen))
  const order = [columns, 2, 0]
  const samples = []
  for (let round = 1; round <= rounds; round++) {
    for (const visible of order) {
      if (visible) {
        deck.show()
        await layout(visible)
      } else deck.hide()
      await until(() => exposed(visible), 'Expected ' + visible + ' exposed guests')
      const confirmed = Date.now()
      await until(() => settled(visible), 'Unexpected freeze state for ' + visible + ' exposed guests')
      const key = { columns, visible, round }
      log('start', key)
      const start = Date.now()
      const time = performance.now()
      const cpu = external ? undefined : process.cpuUsage()
      await wait(duration)
      const delta = external ? undefined : process.cpuUsage(cpu)
      const durationMs = performance.now() - time
      // Include the grace period in the hidden check and exclude GETs
      // initiated before hiding, even if the server saw them later.
      const counts = tiles.map((t) => t.starts.filter((at) => at >= start).length)
      const sample = {
        ...key,
        durationMs,
        mainCpuMs: delta && (delta.user + delta.system) / 1000,
        appWorkingSetKiB: external
          ? undefined
          : app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0),
        requests: counts.reduce((sum, n) => sum + n, 0),
        fetchingColumns: counts.slice(0, visible).filter(Boolean).length,
        hiddenRequests: tiles
          .slice(visible)
          .flatMap((t) => t.starts)
          .filter((at) => at >= confirmed).length,
      }
      log('sample', sample)
      assert.equal(sample.hiddenRequests, 0, 'A hidden guest fetched after exposure changed')
      // Hover can legitimately pause one guest. Only the short smoke check
      // tolerates this, so all full runs have the same number of active tiles.
      assert.ok(
        sample.fetchingColumns >= visible - (smoke ? 1 : 0),
        'Missing refresh. Keep the cursor outside the deck',
      )
      assert.ok(settled(visible), 'Guest freeze state changed during measurement')
      await until(() => exposed(visible), 'Guest exposure changed during measurement')
      samples.push(sample)
    }
    order.push(order.shift())
  }
  deck.show()
  await layout(2)
  await until(() => exposed(2) && settled(2), 'Could not prepare the two visible guests')
  const times = await measureResume(deck, tiles[0].wc, columns, exposed, settled, until)
  const median = (rows, key) => rows.map((s) => s[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
  log('summary', {
    columns,
    resumeP95Ms: times[Math.ceil(times.length * 0.95) - 1],
    medians: order.map((visible) => {
      const rows = samples.filter((s) => s.visible === visible)
      return { visible, mainCpuMs: median(rows, 'mainCpuMs'), appWorkingSetKiB: median(rows, 'appWorkingSetKiB') }
    }),
  })
}

async function measureResume(deck, wc, columns, exposed, settled, until) {
  // Ignore stale frames from before the freeze. Each resume paints a new
  // marker and only a compositor frame with that colour ends the trial.
  await wc.executeJavaScript(`
    const marker = document.body.appendChild(document.createElement('div'))
    marker.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none'
    let trial = 0
    document.addEventListener('resume', () => marker.style.background = ++trial % 2 ? '#ff00ff' : '#00ff00')
  `)
  const times = []
  for (let trial = 1; trial <= trials; trial++) {
    deck.hide()
    await until(() => settled(0), 'Guest did not freeze')
    const paint = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('No new frame after resume')), 12000)
      wc.beginFrameSubscription(false, (frame) => {
        const { width, height } = frame.getSize()
        const pixel = frame
          .crop({ x: Math.floor(width / 2), y: Math.floor(height / 2), width: 1, height: 1 })
          .toBitmap()
        const color = trial % 2 ? 255 : 0
        if (pixel[0] === color && pixel[1] === 255 - color && pixel[2] === color) {
          clearTimeout(timer)
          resolve(performance.now())
        }
      })
    })
    const start = performance.now()
    deck.show()
    const resumeMs = (await paint) - start
    wc.endFrameSubscription()
    await until(() => exposed(2) && settled(2), 'Guest did not resume')
    log('resume', { columns, visible: 2, trial, resumeMs })
    times.push(resumeMs)
  }
  return times.sort((a, b) => a - b)
}

setTimeout(() => app.exit(2), smoke ? 150000 : 3600000)
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
