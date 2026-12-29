import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { executables, startApp, stop, tiles, writeProfile } from './apps.mjs'
import { connect } from './devtools.mjs'
import { Backend } from './responses.mjs'
import { buildState, presets } from './scenarios.mjs'
import { startServer } from './server.mjs'
import { readSnapshot } from './snapshot.mjs'

export const scenarios = {
  home: { preset: 'home', operations: ['HomeTimeline', 'HomeLatestTimeline'], refresh: true },
  list: { preset: 'lists', operations: ['ListLatestTweetsTimeline', 'ListRankedTweetsTimeline'], refresh: true },
  search: { preset: 'searches', operations: ['SearchTimeline'], refresh: true },
  notifications: { preset: 'notifications', operations: ['NotificationsTimeline'] },
  bookmarks: { preset: 'bookmarks', operations: ['Bookmarks'] },
}
const pageSize = 20
const steps = (tile) => (scenarios[tile].refresh ? { initial: 0, refresh: 1, scroll: -pageSize } : { initial: 0 })
const marker = (tile, index) => `DeckCheck[${tile}/${index}]`

// Freeze each feed until its first post is visible. Keep pagination and cursors
// identical to the benchmark, with plain text posts that are unique on screen.
export class VerificationBackend extends Backend {
  newest = 0
  constructor(omit) {
    super(Date.now() - 60000)
    this.omit = omit
  }
  rate() {
    return {}
  }
  graphql(operation, variables, now) {
    if (operation === this.omit) return
    return super.graphql(operation, variables, now)
  }
  page(source, variables, now, wrap) {
    const tile = source.source.startsWith('Home') ? 'home' : source.source.split('/')[0]
    const feed = Object.create(source)
    feed.newest = () => this.newest
    feed.at = (index) => ({
      ...source.at(index),
      text: marker(tile, index),
      media: [],
      quoted: undefined,
      reposted: undefined,
    })
    return super.page(feed, { ...variables, count: pageSize }, now, wrap)
  }
}

function visible(text) {
  if (document.visibilityState !== 'visible' || !document.body) return null
  const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  let count = 0
  while (nodes.nextNode()) {
    const node = nodes.currentNode
    if (!node.data.includes(text)) continue
    const element = node.parentElement
    const { left, right, top, bottom } = element.getBoundingClientRect()
    const x = (left + right) / 2
    const y = (top + bottom) / 2
    if (element.checkVisibility({ opacityProperty: true }) && element.contains(document.elementFromPoint(x, y)))
      count++
  }
  const x = Math.floor(innerWidth / 2)
  const y = Math.floor(innerHeight / 2)
  return { count, point: document.elementFromPoint(x, y) && { x, y } }
}

export function report(apps, rows) {
  const results = []
  for (const app of apps)
    for (const tile of Object.keys(scenarios)) {
      for (const [step, index] of Object.entries(steps(tile))) {
        const row = rows.find((r) => r.app === app && r.tile === tile && r.step === step)
        const expected = marker(tile, index)
        results.push(
          row
            ? { ...row, expected, error: row.error ?? judge(row) }
            : { app, tile, step, expected, observed: 0, requests: [], error: 'skipped' },
        )
      }
    }
  return { ok: results.length > 0 && results.every((r) => !r.error), results }
}

async function bounded(call) {
  let timer
  try {
    return await Promise.race([
      call,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('devtools-timeout')), 5000)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function judge({ requests, observed }) {
  if (!requests.length) return 'missing-request'
  if (observed > 1) return 'duplicate'
  return observed === 1 ? null : 'missing-content'
}

async function readTile(port, expected, scroll) {
  for (const target of await bounded(tiles(port))) {
    const page = await bounded(connect(target.webSocketDebuggerUrl))
    try {
      const result = await bounded(page.evaluate(`(${visible})(${JSON.stringify(expected)})`))
      if (!result) continue
      if (scroll && !result.count && result.point)
        await bounded(
          page.send('Input.dispatchMouseEvent', {
            type: 'mouseWheel',
            ...result.point,
            deltaX: 0,
            deltaY: 280,
          }),
        )
      return result.count
    } finally {
      page.close()
    }
  }
}

// Recovery after missed gestures can replace the entire WebView. Attach to the
// visible target after the automatic request, never to its old copy.
async function check({ debugPort, process: child }, server, tile, step, expected, offset) {
  const outcome = { step, expected, observed: 0, requests: [], error: 'missing-request' }
  const scroll = step === 'scroll'
  const end = performance.now() + (step === 'refresh' ? 45000 : 20000)
  do {
    if (child.exited()) return { ...outcome, error: 'early-exit' }
    const reads = server
      .requests()
      .slice(offset)
      .filter(
        (r) =>
          scenarios[tile].operations.includes(r.operation) &&
          !!r.variables?.cursor?.startsWith('bottom:') === scroll,
      )
    outcome.requests = [...new Set(reads.map((r) => r.operation))]
    if (reads.some((r) => r.type === 'unsupported')) return { ...outcome, error: 'unsupported' }
    if (reads.length || scroll) {
      try {
        const count = await readTile(debugPort, expected, scroll)
        outcome.observed = count ?? 0
        outcome.error = count === undefined ? 'no-visible-tile' : judge(outcome)
        if (count) return outcome
      } catch (error) {
        outcome.error = error.message === 'devtools-timeout' ? error.message : 'devtools'
      }
    }
    await wait(150)
  } while (performance.now() < end)
  return outcome
}

async function verifyTile(app, executable, tile, snapshot, options) {
  const { preset, refresh } = scenarios[tile]
  const state = buildState({ ...presets.empty, [preset]: 1 }, refresh ? 5 : 0)
  const backend = new VerificationBackend(options.omit)
  const dir = await mkdtemp(join(tmpdir(), 'deck-verify-'))
  const results = []
  let child, server
  try {
    server = await startServer(snapshot, { backend, contract: options.contract })
    await writeProfile(app, dir, state, [{ x: 20, y: 20, width: 580, height: 700 }])
    const started = await startApp(app, executable, dir, server)
    child = started.process
    let offset = 0
    for (const [step, index] of Object.entries(steps(tile))) {
      if (step === 'refresh') backend.newest = 1
      const result = await check(started, server, tile, step, marker(tile, index), offset)
      results.push(result)
      if (step === 'initial' && result.error) break
      if (step === 'initial') offset = server.requests().length
    }
  } catch {
    results.push({ step: 'initial', expected: marker(tile, 0), observed: 0, requests: [], error: 'environment' })
  } finally {
    server?.close()
    if (child) await stop(child)
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
  return results.map((r) => ({ app, tile, ...r }))
}

async function run() {
  const { values: options } = parseArgs({
    options: Object.fromEntries(
      ['snapshot', 'electron', 'air', 'omit', 'contract'].map((k) => [k, { type: 'string' }]),
    ),
  })
  const apps = await executables(options)
  if (options.contract) options.contract = JSON.parse(await readFile(options.contract, 'utf8'))
  const snapshot = await readSnapshot(options.snapshot)
  const results = []
  for (const [app, executable] of Object.entries(apps))
    for (const tile of Object.keys(scenarios)) {
      const rows = await verifyTile(app, executable, tile, snapshot, options)
      console.error(app, tile, rows.map((row) => row.error ?? 'ok').join(' '))
      results.push(...rows)
    }
  return report(Object.keys(apps), results)
}

if (import.meta.main) {
  const result = await run().catch(() => ({ ok: false, error: 'environment', results: [] }))
  console.log(JSON.stringify(result))
  if (!result.ok) process.exitCode = 1
}
