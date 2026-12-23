// Diagnose WebView2 separately: writing a Chromium trace slows down browser exit.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { watch } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { initialState, makeColumn, register } from '@timelinedeck/core/model'

const lite = process.argv[2]
assert.ok(lite, 'Expected Lite.exe')
const id = randomUUID()
const dir = join(tmpdir(), 'TimelineDeck-Storage-' + id)
const trace = join(dir, 'startup.json')
const ioTrace = process.argv.includes('--sql-io')
const sqlTrace = ioTrace || process.argv.includes('--sql')
const ioSamples = new Map()
const tiles = sqlTrace || process.argv.includes('--tiles')
const profile = { id: randomUUID(), handle: 'bob', name: 'Bob', badge: 'B', color: '#336699' }
const state = tiles ? register(initialState(), profile) : initialState()
if (tiles) state.decks[0].columns = ['home', 'notifications', 'mentions', 'bookmarks'].map((kind) =>
  makeColumn(profile, kind, state.prefs.defaults))
const mode = tiles ? '--start-perf' : '--storage-perf'
const layout = process.argv.includes('--layout')
const controller = tiles || process.argv.includes('--controller')
assert.ok(!layout || !controller, 'Choose --layout or --controller')
if (layout && process.argv.includes('--large-text')) {
  Object.assign(state.prefs, { language: 'en', theme: 'light', fontSize: 18 })
}
const categories = controller
  ? (sqlTrace ? 'ime,sql,loading,disabled-by-default-file,' : tiles ? 'ime,' : '') +
    'startup,browser,ServiceWorker,prefs,extensions,base,edge_webview,gpu,content,navigation,resource_management,views'
  : layout
    ? 'devtools.timeline,blink,loading,fonts'
    : 'startup,browser,ime,prefs,extensions,base'
if (!tiles) {
  state.decks[0].columns[0].title = '復元したホーム'
  state.searches = ['https://x.com/search?q=lite']
}

function serviceDetails(events, services) {
  const end = services.ts + services.dur
  const children = events.filter((e) => e !== services && e.ts >= services.ts && e.ts + e.dur <= end)
  const prewarm = children.find((e) => e.name === 'chrome_service_worker::PrewarmServiceWorkerRegistrationForDSE')
  const duration = (name) => {
    const e = children.find((event) => event.name === name)
    return e ? e.dur / 1000 : null
  }
  // Nested trace spans overlap. Count the union once, including wrappers.
  let cursor = services.ts
  let covered = 0
  for (const e of children) {
    const until = e.ts + e.dur
    covered += Math.max(0, until - Math.max(cursor, e.ts))
    cursor = Math.max(cursor, until)
  }
  // Keep only the two known system modules, never arbitrary module paths.
  const moduleOffset = (name) => {
    const e = children.find((x) => x.name === 'OnModuleEvent' && x.args?.module_path === name)
    return e && prewarm ? (e.ts - prewarm.ts) / 1000 : null
  }
  return {
    settings: duration('HostContentSettingsMap::HostContentSettingsMap'),
    network: duration('ProfileNetworkContextService::ConfigureNetworkContextParamsInternal'),
    history: duration('HistoryService::Init'),
    prewarm: prewarm ? prewarm.dur / 1000 : null,
    twinApiFromPrewarm: moduleOffset('twinapi.appcore.dll'),
    policyFromPrewarm: moduleOffset('policymanager.dll'),
    uncovered: (services.dur - covered) / 1000,
  }
}

// These are browser-side events, not timestamps of OS process creation.
function controllerPhases(events) {
  const main = events.find((e) => e.name === 'thread_name' && e.args.name === 'CrBrowserMain')
  assert.ok(main, 'No browser main thread in trace')
  const thread = events.filter((e) => e.pid === main.pid && e.tid === main.tid).sort((a, b) => a.ts - b.ts)
  const first = (name) => {
    const event = thread.find((e) => e.name === name)
    assert.ok(event, 'Missing controller trace event: ' + name)
    return event
  }
  const startup = thread.find((e) => e.name === 'Startup.BrowserMessageLoopFirstIdle' && e.ph === 'b')
  const initialize = first('BrowserMainRunnerImpl::Initialize')
  const gpu = first('LaunchGpuProcess')
  const profile = first('ChromeBrowserMainParts::CreateProfile')
  const services = first('BrowserContextDependencyManager::DoCreateBrowserContextServices')
  const create = first('ProfileManager::CreateProfileAsync')
  const window = first('CreateWebView2MinimalWindow')
  const nav = first('Navigator::Navigate')
  // Init may be logged as both an instant event and a duration at the same timestamp.
  const renderer = thread.find((e) => e.name === 'RenderProcessHostImpl::Init' && e.ph === 'X')
    ?? first('RenderProcessHostImpl::Init')
  const launched = first('RenderProcessHostImpl::OnProcessLaunched')
  const ready = events.find((e) => e.name === 'WebView2_CreationTime')
  const between = (a, b) => (b.ts - a.ts) / 1000
  const span = (e) => {
    assert.ok(Number.isFinite(e.dur), 'Missing duration for ' + e.name)
    return { ms: e.dur / 1000, threadMs: Number.isFinite(e.tdur) ? e.tdur / 1000 : null }
  }
  return {
    ...(tiles && tilePhases(thread, events, initialize, gpu, profile, renderer)),
    startupToMain: startup && startup.ts <= initialize.ts ? between(startup, initialize) : null,
    gpuToProfile: between(gpu, profile),
    profile: span(profile),
    register: span(first('chrome::RegisterProfilePrefs')),
    services: span(services),
    serviceDetails: serviceDetails(thread.filter((e) => e.ph === 'X'), services),
    final: span(first('ProfileImpl::DoFinalInit')),
    profileEndToCreate: (create.ts - profile.ts - profile.dur) / 1000,
    createToRenderer: between(create, renderer),
    gpuToRenderer: between(gpu, renderer),
    gpuToRendererThreadMs: Number.isFinite(gpu.tts) && Number.isFinite(renderer.tts)
      ? (renderer.tts - gpu.tts) / 1000 : null,
    rendererToLaunched: between(renderer, launched),
    asyncProfile: span(create),
    window: span(window),
    nav: span(nav),
    creationMs: ready?.args?.browser_creation_time_ms ?? null,
  }
}

// Database paths identify the default and named profiles, but must stay local.
// Only keep the operations on a cookie worker while it loads that store.
function cookieLoads(events, pid, origin) {
  const rows = events.filter((e) => e.pid === pid).sort((a, b) => a.ts - b.ts)
  const open = new Map()
  const loads = []
  for (const e of rows) {
    if (e.name === 'Database::Open') {
      const path = e.args?.path
      open.delete(e.tid)
      if (typeof path === 'string' && /[\\/]Cookies$/i.test(path)) {
        const load = { defaultProfile: /[\\/]Default[\\/]/i.test(path), at: (e.ts - origin) / 1000, operations: [] }
        open.set(e.tid, load)
        loads.push(load)
      }
    }
    const load = open.get(e.tid)
    if (!load) continue
    if (e.name === 'SQLitePersistentCookieStore::Backend::FinishedLoadingCookies') {
      load.end = (e.ts - origin) / 1000
      const samples = ioSamples.get(e.tid) ?? []
      if (ioTrace) {
        const during = samples.filter(({ at }) => at >= load.at && at <= load.end)
        load.samples = during.length
        load.pending = during.filter(({ pending }) => pending).length
      }
      open.delete(e.tid)
    } else if (e.dur >= 1000 && ['Database::CommitTransaction', 'Database::ExecuteWithTimeout', 'File::Flush'].includes(e.name)) {
      load.operations.push({
        name: e.name.split('::')[1], at: (e.ts - origin) / 1000,
        ms: e.dur / 1000, cpu: Number.isFinite(e.tdur) ? e.tdur / 1000 : null,
      })
    }
  }
  return loads
}

// The WebView2 creation event ends before the controller is returned to C#.
// Its total_time_ms anchors the internal trace to the host request (approximately).
function tilePhases(thread, events, main, gpu, profile, renderer) {
  const matching = (name) => thread.filter((e) => e.name === name)
  const creations = events.filter((e) => e.name === 'WebView2_CreationTime').sort((a, b) => a.ts - b.ts)
  assert.equal(creations.length, 5)
  const origin = creations[0].ts - creations[0].args.total_time_ms * 1000
  const times = (rows) => rows.map((e) => (e.ts - origin) / 1000)
  // Keep only timings, never SQL, paths or the contents of a user profile.
  const network = events.find((e) => e.name === 'process_name' && e.args.name === 'Service: network.mojom.NetworkService')
  const sql = network ? events.filter((e) => e.pid === network.pid && e.name === 'ScopedBlockingCall' &&
    e.args?.file_name?.startsWith('sql/') && e.dur >= 1000).sort((a, b) => a.ts - b.ts) : null
  const durations = (name) => matching(name).map((e) => e.dur / 1000)
  return {
    ...(network && sqlTrace && { cookieLoads: cookieLoads(events, network.pid, origin) }),
    networkSql: sql?.map((e) => [(e.ts - origin) / 1000, e.dur / 1000]) ?? null,
    mainAt: (main.ts - origin) / 1000,
    mainToGpu: (gpu.ts - main.ts) / 1000,
    imeMs: durations('ui::InitializeInputMethod')[0],
    tsfMs: durations('TSFBridge::Initialize')[0],
    profileAt: (profile.ts - origin) / 1000,
    rendererAt: (renderer.ts - origin) / 1000,
    createAt: times(creations),
    windowsAt: times(matching('CreateWebView2MinimalWindow')),
    launchAt: times(matching('RenderProcessHostImpl::OnProcessLaunched')),
    priorityAt: times(matching('WebView2_StartupPriorityBoostReappliedOnReady')),
    scriptAt: times(matching('WebView2_AddScriptToExecuteOnDocumentCreated')),
    scriptMs: durations('WebView2_AddScriptToExecuteOnDocumentCreated'),
    showAt: times(matching('WebView2MinimalView::Show')),
  }
}

async function eventsAfterExit() {
  // The browser process can still be writing after Lite exits.
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(await readFile(trace, 'utf8')).traceEvents
    } catch (error) {
      if (i >= 100 || (error.code !== 'ENOENT' && error.code !== 'EBUSY' && !(error instanceof SyntaxError))) throw error
      await delay(100)
    }
  }
}

await mkdir(dir)
const writes = []
let watcher
try {
  await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
  if (controller && !process.argv.includes('--fresh')) {
    // Use a populated data folder. Only the second launch writes a trace.
    await promisify(execFile)(resolve(lite), [mode], {
      timeout: 20000,
      env: { ...process.env, LITE_STORAGE_RUN: id },
    })
    if (!process.argv.includes('--consecutive')) await delay(1000)
  }
  // Watch only the test folder. These are notification times, not flush durations.
  if (sqlTrace) watcher = watch(dir, { recursive: true }, (event, path) => {
    const file = path?.match(/[\\/]Network[\\/]Cookies(-journal|-wal|-shm)?$/i)
    if (file && !/[\\/]Default[\\/]/i.test(path))
      writes.push({ event, file: file[1] ?? 'db', at: Date.now() })
  })
  const { stdout } = await promisify(execFile)(resolve(lite), tiles ? [mode, '--trace', ...(ioTrace ? ['--sql-io'] : [])] : [mode], {
    timeout: 20000,
    env: {
      ...process.env,
      LITE_STORAGE_RUN: id,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--trace-startup=' + categories + ' --trace-startup-duration=3 ' +
        '--trace-startup-format=json --trace-startup-file="' + trace + '"',
    },
  })
  assert.match(stdout, tiles ? /"type":"start"/ : /"type":"storage-paint"/)
  const events = await eventsAfterExit()
  if (tiles) {
    const row = JSON.parse(stdout.split(/\r?\n/).find((line) => line.includes('"type":"start"')))
    assert.equal(row.exposed, 4)
    const { stages } = row
    if (ioTrace) {
      const line = stdout.split(/\r?\n/).find((s) => s.startsWith('sql-io:'))
      assert.ok(line, 'No I/O sampling data')
      for (const sample of line.slice(7).split(';').filter(Boolean)) {
        const [tid, at, pending] = sample.split(',').map(Number)
        if (!ioSamples.has(tid)) ioSamples.set(tid, [])
        ioSamples.get(tid).push({ at, pending })
      }
    }
    const processes = Object.fromEntries(Object.entries(stages)
      .filter(([name]) => /^start[A-Z]/.test(name) && !['startInput', 'startPaint'].includes(name))
      .map(([name, ms]) => [name.slice(5), ms - stages.request]))
    assert.ok(Number.isFinite(processes.Browser), 'Missing browser process start')
    console.log(JSON.stringify({
      fresh: process.argv.includes('--fresh'),
      ...(process.argv.includes('--disk-clock') && { requestEpoch: row.input - stages.startInput + stages.request }),
      host: {
        controller: stages.controller - stages.request,
        first: stages.firstController - stages.request,
        navigate: stages.firstNavigate - stages.request,
        resource: stages.guest1Resource - stages.request,
        hello: stages.guest1Hello - stages.request,
        tile: row.tile - row.input + stages.startInput - stages.request,
        last: row.last - row.input + stages.startInput - stages.request,
      },
      processes,
      ...(sqlTrace && { writes: writes.map(({ event, file, at }) =>
        ({ event, file, at: Math.round(at - row.input + stages.startInput - stages.request) })) }),
      phases: controllerPhases(events),
    }))
  } else if (controller) {
    console.log(JSON.stringify(controllerPhases(events)))
  } else if (layout) {
    // The restored document has the largest layout tree. Keep even small passes
    // on its renderer thread so a second full layout is visible in the output.
    const passes = events.filter((e) => e.name === 'Layout' && e.ph === 'X' && e.args?.beginData)
    const largest = passes.toSorted((a, b) => b.args.beginData.totalObjects - a.args.beginData.totalObjects)[0]
    assert.ok(largest, 'No renderer layout in trace')
    const tasks = events.filter((e) => e.pid === largest.pid && e.tid === largest.tid && e.ph === 'X')
    const layouts = tasks.filter((e) => e.name === 'Layout' && e.args?.beginData)
    const shaping = tasks.filter((e) => e.name === 'InlineNode::ShapeTextIncludingFirstLine')
    console.log(JSON.stringify({
      language: state.prefs.language,
      fontSize: state.prefs.fontSize ?? null,
      layouts: layouts.map(({ dur, args: { beginData } }) => ({
        ms: dur / 1000, dirty: beginData.dirtyObjects, total: beginData.totalObjects,
      })),
      shapingMs: shaping.length ? shaping.reduce((sum, e) => sum + e.dur, 0) / 1000 : null,
    }))
  } else {
    const main = events.find((e) => e.name === 'thread_name' && e.args.name === 'CrBrowserMain')
    assert.ok(main, 'No browser main thread in trace')
    const tasks = events.filter((e) => e.pid === main.pid && e.tid === main.tid && e.ph === 'X')
    // These spans can nest. Report the first occurrence, never their sum.
    const duration = (name) => {
      const event = tasks.find((e) => e.name === name)
      return event ? event.dur / 1000 : null
    }
    console.log(JSON.stringify({
      ime: duration('ui::InitializeInputMethod'),
      tsf: duration('TSFBridge::Initialize'),
      ctor: duration('ProfileImpl::ctor'),
      register: duration('chrome::RegisterProfilePrefs'),
      prefs: duration('chrome_prefs::CreateProfilePrefs'),
      services: duration('BrowserContextDependencyManager::DoCreateBrowserContextServices'),
      asyncProfile: duration('ProfileManager::CreateProfileAsync'),
      nav: duration('Navigator::Navigate'),
    }))
  }
} finally {
  watcher?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
