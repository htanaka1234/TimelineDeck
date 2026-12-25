// Finds where the CPU time and memory of a running app go. Both apps are read
// through Chromium's own tracing, so the same names mean the same work.
import { writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { browser, connect, targets } from './devtools.mjs'

const counters = [
  'TaskDuration',
  'ScriptDuration',
  'LayoutDuration',
  'RecalcStyleDuration',
  'LayoutCount',
  'RecalcStyleCount',
  'JSHeapUsedSize',
  'Nodes',
  'JSEventListeners',
]
const accumulated = new Set(counters.slice(0, 6))

export async function diagnose(port, ms, name) {
  const session = await browser(port)
  const pages = []
  try {
    const all = await targets(port)
    for (const target of all.filter(({ type }) => type === 'page')) {
      const page = await connect(target.webSocketDebuggerUrl)
      pages.push({ url: target.url, page })
      await page.send('Performance.enable')
    }
    const read = async ({ page }) => {
      const { metrics } = await page.send('Performance.getMetrics')
      return Object.fromEntries(metrics.map(({ name, value }) => [name, value]))
    }
    const before = await Promise.all(pages.map(read))
    const cpuTrace = await trace(
      session,
      ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'disabled-by-default-v8.cpu_profiler'],
      () => wait(ms),
    )
    const after = await Promise.all(pages.map(read))
    const tiles = []
    for (const [index, { url, page }] of pages.entries()) {
      const row = { url, visible: (await page.evaluate('document.visibilityState')) === 'visible' }
      for (const key of counters)
        row[key] = accumulated.has(key) ? after[index][key] - before[index][key] : after[index][key]
      tiles.push(row)
    }
    const memoryTrace = await trace(session, ['disabled-by-default-memory-infra'], async () => {
      const { success } = await session.send('Tracing.requestMemoryDump', { levelOfDetail: 'detailed' })
      if (!success) throw Error('Memory dump failed')
    })
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    const types = new Map(processInfo.map(({ id, type }) => [id, type.replace(/^.*\.mojom\./, '')]))
    const result = {
      seconds: ms / 1000,
      targets: all.map(({ type, url }) => ({ type, url })),
      tiles,
      ...cpu(cpuTrace, types),
      memory: memory(memoryTrace, types),
    }
    // The traces hold everything the tables leave out. Chrome and Perfetto can open them.
    const pack = promisify(gzip)
    await writeFile(name + '-cpu.json.gz', await pack(JSON.stringify(cpuTrace)))
    await writeFile(name + '-memory.json.gz', await pack(JSON.stringify(memoryTrace)))
    await writeFile(name + '-diagnosis.json', JSON.stringify(result, null, 1))
    return { file: name + '-diagnosis.json', events: cpuTrace.traceEvents.length }
  } finally {
    for (const { page } of pages) page.close()
    session.close()
  }
}

// What fills the memory of each process, and which page's scripts hold it.
export async function memoryByKind(port, collect = false) {
  const session = await browser(port)
  try {
    // What survives a collection is held by something. The rest is only waiting.
    if (collect)
      for (const { webSocketDebuggerUrl } of (await targets(port)).filter(({ type }) => type === 'page')) {
        const page = await connect(webSocketDebuggerUrl)
        await page.send('HeapProfiler.collectGarbage').finally(page.close)
      }
    const dump = await trace(session, ['disabled-by-default-memory-infra'], async () => {
      const { success } = await session.send('Tracing.requestMemoryDump', { levelOfDetail: 'detailed' })
      if (!success) throw Error('Memory dump failed')
    })
    const { processInfo } = await session.send('SystemInfo.getProcessInfo')
    const types = new Map(processInfo.map(({ id, type }) => [id, type.replace(/^.*\.mojom\./, '')]))
    const tiles = []
    for (const { url, webSocketDebuggerUrl } of (await targets(port)).filter(({ type }) => type === 'page')) {
      const page = await connect(webSocketDebuggerUrl)
      try {
        await page.send('Performance.enable')
        const { metrics } = await page.send('Performance.getMetrics')
        const row = { url }
        for (const { name, value } of metrics)
          if (counters.includes(name) || name === 'Documents') row[name] = value
        tiles.push(row)
      } finally {
        page.close()
      }
    }
    return { processes: memory(dump, types), tiles }
  } finally {
    session.close()
  }
}

async function trace(session, categories, during) {
  await session.send('Tracing.start', {
    transferMode: 'ReturnAsStream',
    traceConfig: {
      recordMode: 'recordAsMuchAsPossible',
      traceBufferSizeInKb: 800000,
      includedCategories: categories,
      excludedCategories: ['*'],
      memoryDumpConfig: {},
    },
  })
  await during()
  const completed = session.once('Tracing.tracingComplete')
  await session.send('Tracing.end')
  const { stream, dataLossOccurred } = await completed
  const parts = []
  for (;;) {
    // Node's WebSocket closes the connection on messages above about 4 MiB.
    const { data, base64Encoded, eof } = await session.send('IO.read', { handle: stream, size: 1 << 20 })
    parts.push(Buffer.from(data, base64Encoded ? 'base64' : 'utf8'))
    if (eof) break
  }
  await session.send('IO.close', { handle: stream })
  if (dataLossOccurred) console.warn('The trace buffer was full. Shorten --diagnose.')
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

const kinds = [
  ['measurement', /^CpuProfiler::/],
  ['gc', /GC|Garbage|Heap::/i],
  [
    'script',
    /^(FunctionCall|EvaluateScript|TimerFire|FireAnimationFrame|FireIdleCallback|RunMicrotasks|EventDispatch|XHR|v8\.|V8\.)/,
  ],
  [
    'style and layout',
    /^(Layout|UpdateLayoutTree|InvalidateLayout|ScheduleStyle|IntersectionObserver|HitTest|ComputeIntersections)/,
  ],
  [
    'paint',
    /^(PrePaint|Paint|Layerize|UpdateLayer|Commit|RasterTask|CompositeLayers|DrawFrame|GPUTask|ActivateLayerTree|BeginFrame|RequestMainThreadFrame)/,
  ],
  ['image', /Image|DrawLazyPixelRef/],
  ['network', /^(Resource|ParseHTML)/],
]
const kindOf = (name) => kinds.find(([, pattern]) => pattern.test(name))?.[0] ?? 'other task'

export function cpu({ traceEvents }, types) {
  const threads = new Map()
  const threadNames = new Map()
  const profiles = new Map()
  for (const event of traceEvents) {
    const thread = event.pid + '/' + event.tid
    if (event.name === 'thread_name') threadNames.set(thread, event.args.name)
    else if (event.name === 'ProfileChunk' || event.name === 'Profile') {
      const key = event.pid + '/' + event.id
      if (!profiles.has(key)) profiles.set(key, { pid: event.pid, chunks: [] })
      profiles.get(key).chunks.push(event)
    } else if (event.ph === 'X') {
      if (!threads.has(thread)) threads.set(thread, [])
      threads.get(thread).push(event)
    }
  }
  const work = new Map()
  const events = new Map()
  const add = (map, key, ms) => map.set(key, (map.get(key) ?? 0) + ms)
  for (const [thread, list] of threads) {
    const role = types.get(list[0].pid) ?? 'other'
    list.sort((a, b) => a.ts - b.ts || (b.dur ?? 0) - (a.dur ?? 0))
    // An event contains the events that start before it ends. Count each moment once.
    const stack = []
    const close = (item) => {
      const ms = Math.max(0, item.own) / 1000
      add(work, `${role} | ${threadNames.get(thread) ?? 'thread'} | ${kindOf(item.name)}`, ms)
      add(events, `${role} | ${item.name}`, ms)
    }
    for (const event of list) {
      while (stack.length && stack.at(-1).end <= event.ts) close(stack.pop())
      const time = event.tdur ?? event.dur ?? 0
      if (stack.length) stack.at(-1).own -= time
      stack.push({ name: event.name, end: event.ts + (event.dur ?? 0), own: time })
    }
    while (stack.length) close(stack.pop())
  }
  const sources = new Map()
  const functions = new Map()
  for (const { pid, chunks } of profiles.values()) {
    chunks.sort((a, b) => a.ts - b.ts)
    const nodes = new Map()
    // The first sample also covers the start of the profiler itself, up to a second.
    let started = false
    for (const { args } of chunks) {
      const data = args.data
      for (const node of data.cpuProfile?.nodes ?? []) nodes.set(node.id, node)
      const samples = data.cpuProfile?.samples ?? []
      const deltas = data.timeDeltas ?? data.cpuProfile?.timeDeltas ?? []
      for (const [index, id] of samples.entries()) {
        if (!started) {
          started = true
          continue
        }
        const ms = Math.max(0, deltas[index] ?? 0) / 1000
        const { source, label } = origin(nodes, id)
        if (label === '(idle)') continue
        add(sources, `${types.get(pid) ?? 'other'} | ${source}`, ms)
        add(functions, `${source} | ${label}`, ms)
      }
    }
  }
  return { work: top(work, 80), events: top(events, 60), sources: top(sources, 40), functions: top(functions, 80) }
}

// Built-in functions have no address, so credit them to the script that called them.
function origin(nodes, id) {
  const { functionName, lineNumber, columnNumber } = nodes.get(id)?.callFrame ?? { functionName: '(unknown)' }
  if (/^\((idle|program|garbage collector|root)\)$/.test(functionName))
    return { source: 'engine', label: functionName }
  const label = `${functionName || '(anonymous)'}:${lineNumber ?? 0}:${columnNumber ?? 0}`
  for (let node = nodes.get(id); node; node = nodes.get(node.parent)) {
    const { url } = node.callFrame
    if (url)
      return {
        source: url.replace('https://abs.twimg.com/responsive-web/client-web/', 'X: ').slice(0, 160),
        label,
      }
  }
  return { source: '(no address)', label }
}

const top = (map, count) =>
  [...map]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([name, ms]) => ({ name, ms: Math.round(ms * 10) / 10 }))

export function memory({ traceEvents }, types) {
  const rows = new Map()
  for (const { ph, pid, args } of traceEvents) {
    if (ph !== 'v' || !args?.dumps) continue
    if (!rows.has(pid)) rows.set(pid, { pid, role: types.get(pid) ?? 'other', mib: {}, objects: {} })
    const row = rows.get(pid)
    const { process_totals: totals, allocators } = args.dumps
    if (totals?.private_footprint_bytes) row.privateMib = mib(totals.private_footprint_bytes)
    if (!allocators) continue
    const children = new Map()
    for (const name of Object.keys(allocators)) {
      const parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : ''
      if (!children.has(parent)) children.set(parent, new Set())
      children.get(parent).add(name)
    }
    // Some levels only exist in the names of their children.
    for (const name of [...children.keys()])
      for (let at = name; at;) {
        const parent = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : ''
        if (!children.has(parent)) children.set(parent, new Set())
        children.get(parent).add(at)
        at = parent
      }
    const size = (name) => {
      const value = allocators[name]?.attrs?.size?.value
      if (value !== undefined) return parseInt(value, 16)
      return [...(children.get(name) ?? [])].reduce((sum, child) => sum + size(child), 0)
    }
    for (const name of children.get('') ?? []) if (name !== 'global') row.mib[name] = mib(size(name))
    for (const parent of ['v8', 'partition_alloc/partitions'])
      for (const name of children.get(parent) ?? []) row.mib[name] = mib(size(name))
    for (const [name, { attrs }] of Object.entries(allocators))
      if (/^blink_objects\/\w+$/.test(name) && attrs?.object_count)
        row.objects[name.slice(14)] = parseInt(attrs.object_count.value, 16)
  }
  return [...rows.values()]
}
const mib = (value) => Math.round((typeof value === 'string' ? parseInt(value, 16) : value) / 104857.6) / 10
