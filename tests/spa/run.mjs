// Compares Air and Electron on X's official web client with simulated responses.
// See docs/spa-benchmark.md.
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { cpus, release } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { browserSwitches, launch, writeProfile } from './apps.mjs'
import { browser, connect, targets, until } from './devtools.mjs'
import { diagnose, memoryByKind } from './diagnose.mjs'
import { deviceMs, gpuMemory, kernelPools } from './gpu.mjs'
import { median, snapshot, Usage } from './processes.mjs'
import { buildState, presets, rows } from './scenarios.mjs'
import { startServer } from './server.mjs'
import { readSnapshot, snapshotDir } from './snapshot.mjs'

const { values: options } = parseArgs({
  options: {
    air: { type: 'string' },
    electron: { type: 'string' },
    scenario: { type: 'string', default: 'standard' },
    decks: { type: 'string' },
    messages: { type: 'string' },
    bookmarks: { type: 'string' },
    lists: { type: 'string' },
    searches: { type: 'string' },
    rounds: { type: 'string', default: '3' },
    settle: { type: 'string', default: '30' },
    steady: { type: 'string', default: '180' },
    scroll: { type: 'string', default: '10' },
    delay: { type: 'string', default: '50' },
    screen: { type: 'string', default: '0,0,1920,1040' },
    scale: { type: 'string', default: '1' },
    refresh: { type: 'string' },
    diagnose: { type: 'string', default: '0' },
    'electron-switches': { type: 'string', default: '' },
    hardware: { type: 'boolean', default: false },
    soak: { type: 'string', default: '0' },
    keep: { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
  },
})
const number = (key, minimum = 0) => {
  const value = Number(options[key])
  if (!Number.isFinite(value) || value < minimum) throw Error('Invalid --' + key)
  return value
}
const scenario = { ...presets[options.scenario] }
if (!scenario.decks) throw Error('Use --scenario=' + Object.keys(presets).join('|'))
for (const key of Object.keys(scenario))
  if (options[key] !== undefined) scenario[key] = number(key, key === 'decks' ? 1 : 0)
const rounds = number('rounds', 1)
const [x, y, width, height] = options.screen.split(',').map(Number)
if (![x, y, width, height].every(Number.isInteger)) throw Error('Use --screen=x,y,width,height in physical pixels')

const apps = {}
if (options.air) apps.air = { file: resolve(options.air), args: [] }
if (options.electron) {
  // A checkout directory is started with the development Electron.
  const { default: development } = options.electron === '.' ? await import('electron') : {}
  apps.electron = development
    ? { file: development, args: [resolve('.'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] }
    : { file: resolve(options.electron), args: [] }
}
const names = Object.keys(apps)
if (!names.length) throw Error('Pass --air=<TimelineDeckLite.exe> and/or --electron=<TimelineDeck.exe or .>')
if (options.keep && names.length > 1) throw Error('Use --keep with one app')

const state = buildState(scenario, options.refresh === undefined ? undefined : number('refresh'))
const hasTiles = state.decks.some((deck) => deck.columns.length)
const bounds = rows({ x, y, width, height }, scenario.decks)
const server = await startServer(await readSnapshot(), {
  delay: number('delay'),
  log: options.verbose ? console.error : undefined,
})
const work = join(snapshotDir, 'profiles')
const output = join(snapshotDir, 'results', new Date().toISOString().replace(/\W/g, '-') + '.jsonl')
await mkdir(join(snapshotDir, 'results'), { recursive: true })
const record = (row) => appendFile(output, JSON.stringify(row) + '\n')
await record({ type: 'run', scenario, options, node: process.version, cpu: cpus()[0].model, os: release() })
const contents = () => server.requests().filter((row) => row.type === 'content')
const tiles = async (port) =>
  (await targets(port)).filter((t) => t.type === 'page' && /^https:\/\/x\.com\//.test(t.url))

const results = []
let running
try {
  await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  for (const app of names) {
    // Air stores physical pixels, Electron device independent ones.
    const scale = app === 'air' ? 1 : number('scale', 0.5)
    const boxes = bounds.map((box) =>
      Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.round(v / scale)])),
    )
    await writeProfile(app, join(work, app), state, boxes)
  }
  if (options.keep) await keep(names[0])
  else if (number('soak')) {
    for (const app of names) await soak(app)
    console.log(output)
  } else {
    // The first start fills the browser caches and is reported apart.
    for (const app of names) await measure(app, 0)
    for (let round = 1; round <= rounds; round++) {
      for (const app of names) results.push(await measure(app, round))
      names.reverse()
    }
    const summary = summarize()
    await writeFile(output.replace(/jsonl$/, 'md'), summary)
    console.log('\n' + summary + '\n' + output)
  }
} finally {
  if (running) await stop(running)
  server.close()
}

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((done) => probe.once('listening', done))
  const { port } = probe.address()
  await new Promise((done) => probe.close(done))
  return port
}

async function start(app) {
  const debugPort = await freePort()
  server.restart()
  const launched = Date.now()
  const extra = app === 'electron' ? options['electron-switches'].split(' ').filter(Boolean) : []
  const executable = options.hardware ? { ...apps[app], args: [...apps[app].args, '--hardware'] } : apps[app]
  running = launch(app, executable, join(work, app), [...browserSwitches(server, debugPort), ...extra])
  return { process: running, debugPort, launched }
}

async function stop(app) {
  running = undefined
  if (!app.exited()) {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
    else process.kill(app.pid)
  }
  await app.closed
  await wait(2000)
}

async function keep(app) {
  const { process: child, debugPort } = await start(app)
  console.log(`${app}: DevTools http://127.0.0.1:${debugPort}. Close the app to finish.`)
  await child.closed
  running = undefined
}

async function measure(app, round) {
  const { process: child, debugPort, launched } = await start(app)
  const usage = new Usage(child.pid)
  const alive = () => {
    if (child.exited()) throw Error(`${app} exited early\n${child.output()}`)
  }
  // Visible tiles have loaded once no further one reports content for five seconds.
  await until(
    () => {
      alive()
      if (!hasTiles) return Date.now() - launched > 10000
      const last = contents().at(-1)
      return last && Date.now() - last.at > 5000
    },
    `${app} did not show any posts`,
    120000,
  )
  const shown = contents().map((row) => row.at - launched)
  const startup = usage.finish()
  const row = {
    type: 'result',
    app,
    round,
    startup: { firstMs: shown[0], lastMs: shown.at(-1), tiles: shown.length, cpuMs: startup.cpuMs },
  }
  if (round) {
    await wait(number('settle') * 1000)
    row.steady = await sampled(child, number('steady') * 1000, alive)
    row.roles = await roles(child.pid, debugPort, row.steady.each)
    row.layout = await layout(debugPort)
    row.scroll = await scroll(child, debugPort)
    // Tracing costs CPU time itself, so it follows every other measurement.
    if (number('diagnose'))
      row.diagnosis = await diagnose(
        debugPort,
        number('diagnose') * 1000,
        output.replace(/\.jsonl$/, `-${app}-${round}`),
      )
  }
  await record(row)
  await record({ type: 'requests', app, round, launched, requests: server.requests() })
  await stop(child)
  console.log(
    `${app} ${round || 'warm-up'}: ${JSON.stringify({ ...row.startup, steady: row.steady, scroll: row.scroll })}`,
  )
  return row
}

// Keeps one app running and scrolling, and records what grows: its own processes,
// its graphics memory, or the kernel memory that drivers use.
async function soak(app) {
  const deviceBefore = deviceMs()
  const { process: child, debugPort, launched } = await start(app)
  await until(() => contents().length, `${app} did not show any posts`, 120000)
  const end = Date.now() + number('soak') * 60000
  for (let sample = 0; Date.now() < end; sample++) {
    const next = wait(60000)
    if (child.exited()) throw Error(`${app} exited early\n${child.output()}`)
    const scrolled = await scroll(child, debugPort)
    const processes = [...snapshot(child.pid)].map(([id, value]) => ({ pid: Number(id.split('@')[0]), ...value }))
    const row = {
      type: 'soak',
      app,
      hardware: options.hardware,
      minutes: (Date.now() - launched) / 60000,
      scroll: scrolled && { cpuPercent: scrolled.cpuPercent, fps: scrolled.fps, frameP95Ms: scrolled.frameP95Ms },
      roles: await roles(child.pid, debugPort, processes),
      gpu: await gpuMemory(new Set(processes.map(({ pid }) => pid))),
      ...kernelPools(),
      memory: sample % 10 === 5 ? await memoryByKind(debugPort) : undefined,
      // Rarely, because every new device could itself add to a driver leak.
      deviceMs: sample % 10 ? undefined : sample ? deviceMs() : deviceBefore,
    }
    await record(row)
    console.log(JSON.stringify({ ...row, memory: undefined }))
    await next
  }
  const memory = await memoryByKind(debugPort, true)
  const collected = await roles(
    child.pid,
    debugPort,
    [...snapshot(child.pid)].map(([id, value]) => ({ pid: Number(id.split('@')[0]), ...value })),
  )
  await stop(child)
  await record({
    type: 'soak-end',
    app,
    hardware: options.hardware,
    memory,
    roles: collected,
    ...kernelPools(),
    deviceMs: deviceMs(),
  })
  await record({ type: 'requests', app, launched, requests: server.requests() })
}

async function sampled(child, ms, alive) {
  const from = Date.now()
  const usage = new Usage(child.pid)
  while (Date.now() - from < ms) {
    await wait(Math.min(5000, ms - (Date.now() - from)))
    alive()
    usage.sample()
  }
  const reads = server
    .requests()
    .filter((row) => row.type === 'graphql' && row.at >= from && /Timeline$|^Bookmarks$/.test(row.operation))
  return { ...usage.finish(), reads: reads.length }
}

// Chromium names its own processes. In Air the host is a separate process as well.
async function roles(root, port, each) {
  const session = await browser(port)
  const { processInfo } = await session.send('SystemInfo.getProcessInfo').finally(session.close)
  const names = new Map(processInfo.map(({ id, type }) => [id, type.replace(/^.*\.mojom\./, '')]))
  const rows = {}
  for (const { pid, cpuMs, privateBytes } of each) {
    const role = names.get(pid) ?? (pid === root ? 'host' : 'other')
    const row = (rows[role] ??= { processes: 0, cpuMs: 0, privateBytes: 0 })
    row.processes++
    row.cpuMs += cpuMs
    row.privateBytes += privateBytes
  }
  return rows
}

async function layout(port) {
  const sizes = []
  for (const target of await tiles(port)) {
    const page = await connect(target.webSocketDebuggerUrl)
    try {
      sizes.push(
        await page.evaluate(`({ url: location.href, visible: document.visibilityState === 'visible',
          width: Math.round(innerWidth * devicePixelRatio), height: Math.round(innerHeight * devicePixelRatio),
          posts: document.querySelectorAll('[data-testid=cellInnerDiv]').length })`),
      )
    } finally {
      page.close()
    }
  }
  return sizes
}

// Turns the wheel over the first visible Home, list and search tiles, one after another.
async function scroll(child, port) {
  const seconds = number('scroll')
  if (!seconds) return
  const usage = new Usage(child.pid)
  const frames = []
  let count = 0
  for (const kind of ['/home', '/i/lists/', '/search']) {
    for (const target of (await tiles(port)).filter((t) => new URL(t.url).pathname.startsWith(kind))) {
      const page = await connect(target.webSocketDebuggerUrl)
      try {
        if ((await page.evaluate('document.visibilityState')) !== 'visible') continue
        const [w, h] = await page.evaluate(`(() => {
          let last = 0
          window.benchFrames = []
          const tick = (now) => {
            if (!window.benchFrames) return
            if (last) benchFrames.push(now - last)
            last = now
            requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
          return [innerWidth, innerHeight]
        })()`)
        const end = Date.now() + seconds * 1000
        while (Date.now() < end) {
          const event = { type: 'mouseWheel', x: w / 2, y: h / 2, deltaX: 0, deltaY: 120 }
          const next = wait(100)
          await page.send('Input.dispatchMouseEvent', event)
          await next
        }
        usage.sample()
        frames.push(
          ...(await page.evaluate(
            '(() => { const f = benchFrames; benchFrames = null; scrollTo(0, 0); return f })()',
          )),
        )
        count++
        break
      } finally {
        page.close()
      }
    }
  }
  if (!count) return
  frames.sort((a, b) => a - b)
  const total = frames.reduce((sum, value) => sum + value, 0)
  return {
    ...usage.finish(),
    tiles: count,
    fps: (frames.length / total) * 1000,
    frameP95Ms: frames[Math.floor(frames.length * 0.95)],
    slowFrames: frames.filter((value) => value > 50).length,
  }
}

function summarize() {
  const shown = names.toSorted()
  const mib = (value) => value / 1048576
  const metrics = [
    ['起動から最初の投稿 (ms)', (r) => r.startup.firstMs, 0],
    ['起動から表示中の全タイル (ms)', (r) => r.startup.lastMs, 0],
    ['投稿を表示したタイル数', (r) => r.startup.tiles, 0],
    ['起動中の CPU 時間 (ms)', (r) => r.startup.cpuMs, 0],
    ['定常時の CPU (1 論理コア = 100%)', (r) => r.steady.cpuPercent, 2],
    ['定常時の専有メモリ (MiB)', (r) => mib(r.steady.privateBytes), 0],
    ['定常時の専有メモリの最大 (MiB)', (r) => mib(r.steady.peakPrivateBytes), 0],
    ['プロセス数', (r) => r.steady.processes, 0],
    ['定常時のタイムライン取得回数', (r) => r.steady.reads, 0],
    ['スクロール中の CPU (1 論理コア = 100%)', (r) => r.scroll?.cpuPercent, 1],
    ['スクロール中の平均 fps', (r) => r.scroll?.fps, 1],
    ['スクロール中のフレーム間隔 p95 (ms)', (r) => r.scroll?.frameP95Ms, 1],
    ['50 ms を超えたフレーム数', (r) => r.scroll?.slowFrames, 0],
  ]
  const lines = [
    `構成: ${JSON.stringify(scenario)}、${rounds} 回の中央値`,
    '',
    `| 指標 | ${shown.join(' | ')} |`,
    `| --- |${' ---: |'.repeat(shown.length)}`,
  ]
  for (const [title, read, digits] of metrics) {
    const cells = shown.map((app) => {
      const value = median(
        results
          .filter((r) => r.app === app)
          .map(read)
          .filter(Number.isFinite),
      )
      return value === null ? '-' : value.toFixed(digits)
    })
    lines.push(`| ${title} | ${cells.join(' | ')} |`)
  }
  lines.push('', '定常時の内訳。CPU は 1 分あたりの ms、メモリは専有メモリの MiB。', '')
  lines.push(`| プロセス | ${shown.map((app) => `${app} 数 | ${app} CPU | ${app} メモリ`).join(' | ')} |`)
  lines.push(`| --- |${' ---: |'.repeat(shown.length * 3)}`)
  const roleNames = [...new Set(results.flatMap((r) => Object.keys(r.roles)))].sort()
  for (const role of roleNames) {
    const cells = shown.flatMap((app) => {
      const own = results.filter((r) => r.app === app)
      const value = (read) => median(own.map((r) => (r.roles[role] ? read(r.roles[role], r) : 0)))
      return [
        value((v) => v.processes).toFixed(0),
        value((v, r) => (v.cpuMs / r.steady.seconds) * 60).toFixed(0),
        value((v) => mib(v.privateBytes)).toFixed(0),
      ]
    })
    lines.push(`| ${role} | ${cells.join(' | ')} |`)
  }
  const visible = (app) => results.find((r) => r.app === app).layout.filter((tile) => tile.visible)
  const layouts = shown.map((app) => {
    const sizes = visible(app).map((tile) => `${tile.width}×${tile.height}`)
    return `${app}: ${sizes.sort().join(', ')}`
  })
  lines.push('', '表示中のタイル (物理ピクセル): ' + layouts.join(' / '))
  // The window frames of the apps differ by a few pixels.
  const areas = shown.map((app) => visible(app).reduce((sum, tile) => sum + tile.width * tile.height, 0))
  const counts = new Set(shown.map((app) => visible(app).length))
  if (counts.size > 1 || Math.max(...areas) > Math.min(...areas) * 1.05)
    lines.push('', '注意: タイルの表示数か面積がアプリ間で違います。--scale と --screen を確認してください。')
  if (server.unknown.size)
    lines.push('', '応答を用意していない要求: ' + [...server.unknown].map(([k, n]) => `${k} ×${n}`).join(', '))
  return lines.join('\n') + '\n'
}
