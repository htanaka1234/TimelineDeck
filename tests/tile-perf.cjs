const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { app, BrowserWindow, screen, session, webContents } = require('electron')
const { initialState, register, id } = require('@timelinedeck/core/model')
const { timeline, performanceColumns } = require('./timeline-fixture.cjs')

const smoke = process.argv.includes('--smoke')
const external = process.argv.includes('--external')
const probe = process.argv.includes('--probe-spinners')
const variants = process.argv.filter((arg) => arg.startsWith('--variant='))
const variant = variants[0]?.slice(10) ?? (probe ? 'baseline' : 'default')
if (
  variants.length > 1 ||
  !['default', 'baseline', 'spinner', 'software', 'limit'].includes(variant) ||
  (probe && variants.length)
)
  throw Error('Choose one Electron benchmark variant')
if (probe) process.argv.push('--variant=baseline')
if (variant === 'limit') app.commandLine.appendSwitch('renderer-process-limit', '2')
if (probe && !process.argv.includes('--two-only')) throw Error('Use --probe-spinners with --two-only')
const rounds = process.argv.includes('--resume-only') ? 0 : smoke ? 1 : probe ? 4 : 5
const duration = smoke ? 6000 : probe ? 30000 : 60000
const resumeProbe = process.argv.includes('--resume-probe')
const trials = (smoke ? 2 : 50) * (resumeProbe ? 2 : 1)
const log = (type, data) => console.log(JSON.stringify({ type, at: new Date().toISOString(), ...data }))
const profile = { id: id(), handle: 'perf', name: 'Test', badge: 'T', color: '#3388cc' }
const state = register(initialState(), profile)
state.prefs.idleMinutes = 0
state.prefs.widePostText = false
const dir =
  process.argv.includes('--reuse') && process.env.TIMELINE_PERF_DIR
    ? process.env.TIMELINE_PERF_DIR
    : fs.mkdtempSync(path.join(process.env.TIMELINE_PERF_DIR || process.cwd(), '.test-tile-perf-'))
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
    return new Response(timeline(q, true), { headers: { 'Content-Type': 'text/html' } })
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
    variant,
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
  // Match Lite's React boot poll. Keep the default for unrelated test waits.
  const pollMs = 15
  await until(shell, 'Deck did not start', 12000, pollMs)
  const deck = shell()
  const area = display.workArea
  deck.unmaximize()
  deck.setBounds({ ...area, width: Math.min(area.width, 1280), height: Math.min(area.height, 680) })
  deck.setAlwaysOnTop(true)
  deck.show()
  await until(
    () => deck.webContents.executeJavaScript('!!document.querySelector(".app")'),
    'Deck did not boot',
    12000,
    pollMs,
  )
  log('ready', { content: deck.getContentBounds() })
  if (process.argv.includes('--gpu-comparison') || process.argv.includes('--frames')) {
    await deck.webContents.executeJavaScript(
      'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))',
    )
    log('frames', {})
    if (process.argv.includes('--timing')) {
      const timing = await deck.webContents.executeJavaScript(`({
        age: performance.now(),
        interactive: performance.getEntriesByType('navigation')[0].domInteractive,
        paint: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        posts: document.querySelectorAll('.post').length
      })`)
      log('timing', timing)
    }
  }
  if (process.argv.includes('--graphics')) {
    await wait(3000)
    log('layer', { layer: 'ui' })
    await wait(1000)
    log('graphics', { features: app.getGPUFeatureStatus() })
    return
  }
  if (process.argv.includes('--startup')) return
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
  for (const column of performanceColumns(profile, columns)) {
    const q = new URL(column.url).searchParams.get('q')
    const starts = []
    requests.set(q, starts)
    tiles.push({ column, starts, frozen: false })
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
  const twoOnly = process.argv.includes('--two-only')
  const allOnly = process.argv.includes('--all-only')
  const order = twoOnly ? [2] : allOnly ? [columns] : [columns, 2, 0]
  if (process.argv.includes('--split-transition') && !smoke && rounds > 0) {
    deck.show()
    await layout(columns)
    await until(() => exposed(columns) && settled(columns), 'Expected all guests before warmup')
    log('warmup', { columns })
    await wait(150000)
  }
  if (twoOnly || allOnly) {
    const visible = order[0]
    await layout(visible)
    await until(() => exposed(visible) && settled(visible), 'Expected ' + visible + ' visible guests')
    await wait(10000)
    const spinners = await deck.webContents.executeJavaScript(
      "document.getAnimations().filter(a => a.effect?.target?.matches('.column .web .spinner')).length",
    )
    log('configuration', {
      variant,
      spinners,
      gpu: app.getGPUFeatureStatus().gpu_compositing,
      limit: app.commandLine.getSwitchValue('renderer-process-limit'),
      tileRenderers: new Set(tiles.map((t) => t.wc.getOSProcessId())).size,
    })
    log('roles', {
      shell: deck.webContents.getOSProcessId(),
      gpu: app.getAppMetrics().find((p) => p.type === 'GPU')?.pid,
    })
  }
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
      const split = process.argv.includes('--split-transition')
      const settledAt = Date.now()
      if (split) {
        log('transition', key)
        await wait(2500)
      }
      if (probe) {
        // ABBA within one process tree. Only the two middle intervals suppress the animation.
        const paused = round === 2 || round === 3
        key.spinners = await deck.webContents.executeJavaScript(`
          document.querySelectorAll('.column .web .spinner').forEach(el => el.style.animation = '${paused ? 'none' : ''}')
          document.getAnimations().filter(a => a.effect?.target?.matches('.column .web .spinner')).length
        `)
      }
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
      if (split || process.argv.includes('--request-times')) {
        for (let tile = 0; tile < visible; tile++) {
          const ms = tiles[tile].starts.filter((at) => at >= (split ? settledAt : start)).map((at) => at - start)
          log('request-times', { ...key, tile, leadMs: split ? start - settledAt : 0, ms })
        }
      }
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
  if (twoOnly || allOnly) return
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
    document.addEventListener('resume', () => {
      marker.style.background = ++trial % 2 ? '#ff00ff' : '#00ff00'
      requestAnimationFrame(() => requestAnimationFrame(() => window.renderedAt = Date.now()))
    })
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
    // Same IPC for both groups. Alternate ABBA so both span the full run.
    if (resumeProbe) log('probe', { measured: trial % 4 === 2 || trial % 4 === 3 })
    const shownAt = Date.now()
    const start = performance.now()
    deck.show()
    const resumeMs = (await paint) - start
    wc.endFrameSubscription()
    await until(() => exposed(2) && settled(2), 'Guest did not resume')
    let renderedAt
    await until(
      async () => (renderedAt = await wc.executeJavaScript('window.renderedAt')) >= shownAt,
      'No second frame',
    )
    log('resume', { columns, visible: 2, trial, resumeMs, frameMs: renderedAt - shownAt })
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
