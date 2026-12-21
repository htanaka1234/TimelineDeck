// Diagnose WebView2 separately: writing a Chromium trace slows down browser exit.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { initialState } from '@timelinedeck/core/model'

const lite = process.argv[2]
assert.ok(lite, 'Expected Lite.exe')
const id = randomUUID()
const dir = join(tmpdir(), 'TimelineDeck-Storage-' + id)
const trace = join(dir, 'startup.json')
const state = initialState()
const layout = process.argv.includes('--layout')
const controller = process.argv.includes('--controller')
assert.ok(!layout || !controller, 'Choose --layout or --controller')
if (layout && process.argv.includes('--large-text')) {
  Object.assign(state.prefs, { language: 'en', theme: 'light', fontSize: 18 })
}
const categories = controller
  ? 'startup,browser,ServiceWorker,prefs,extensions,base,edge_webview,gpu,content,navigation,resource_management,views'
  : layout
    ? 'devtools.timeline,blink,loading,fonts'
    : 'startup,browser,ime,prefs,extensions,base'
state.decks[0].columns[0].title = '復元したホーム'
state.searches = ['https://x.com/search?q=lite']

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
try {
  await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
  if (controller) {
    // Use a populated data folder. Only the second launch writes a trace.
    await promisify(execFile)(resolve(lite), ['--storage-perf'], {
      timeout: 20000,
      env: { ...process.env, LITE_STORAGE_RUN: id },
    })
    if (!process.argv.includes('--consecutive')) await delay(1000)
  }
  const { stdout } = await promisify(execFile)(resolve(lite), ['--storage-perf'], {
    timeout: 20000,
    env: {
      ...process.env,
      LITE_STORAGE_RUN: id,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        '--trace-startup=' + categories + ' --trace-startup-duration=3 ' +
        '--trace-startup-format=json --trace-startup-file="' + trace + '"',
    },
  })
  assert.match(stdout, /"type":"storage-paint"/)
  const events = await eventsAfterExit()
  if (controller) {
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
  await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
}
