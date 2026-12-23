import koffi from 'koffi'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { family, summarize } from './metrics.mjs'
import { resolve } from 'node:path'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'

const kernel = koffi.load('kernel32.dll')
const create = kernel.func('intptr_t CreateToolhelp32Snapshot(uint32_t, uint32_t)')
const first = kernel.func('int Process32FirstW(intptr_t, void*)')
const next = kernel.func('int Process32NextW(intptr_t, void*)')
const open = kernel.func('intptr_t OpenProcess(uint32_t, int, uint32_t)')
const close = kernel.func('int CloseHandle(intptr_t)')
const times = kernel.func('int GetProcessTimes(intptr_t,void*,void*,void*,void*)')
const cycles = kernel.func('int QueryProcessCycleTime(intptr_t,void*)')
const memory = kernel.func('int K32GetProcessMemoryInfo(intptr_t,void*,uint32_t)')
function snapshot(root, single = false) {
  const handle = create(2, 0)
  const entry = Buffer.alloc(568)
  entry.writeUInt32LE(entry.length)
  const parents = new Map()
  try {
    for (let ok = first(handle, entry); ok; ok = next(handle, entry))
      parents.set(entry.readUInt32LE(8), entry.readUInt32LE(32))
  } finally {
    close(handle)
  }
  const result = new Map()
  for (const pid of family(root, parents)) {
    const h = open(0x1000, 0, pid)
    if (!h) throw Error('OpenProcess ' + pid)
    try {
      const mem = Buffer.alloc(80),
        t = Buffer.alloc(32)
      if (!memory(h, mem, 80) || !times(h, t, t.subarray(8), t.subarray(16), t.subarray(24)))
        throw Error('metrics ' + pid)
      const counter = Buffer.alloc(8)
      if (!cycles(h, counter)) throw Error('QueryProcessCycleTime ' + pid)
      result.set(pid + '@' + t.readBigUInt64LE(), {
        cycles: Number(counter.readBigUInt64LE()),
        cpuMs: Number(t.readBigUInt64LE(16) + t.readBigUInt64LE(24)) / 10000,
        workingSet: Number(mem.readBigUInt64LE(16)),
        privateBytes: Number(mem.readBigUInt64LE(72)),
      })
    } finally {
      close(h)
    }
  }
  if (!single && result.size < 2) throw Error('Missing child processes')
  return result
}

const [target, ...args] = process.argv.slice(2)
if (args.includes('--resume-probe') && (target !== 'electron' || !args.includes('--resume-only')))
  throw Error('Use electron --resume-only --resume-probe')
if (!target || !['x64', 'arm64'].includes(process.arch))
  throw Error('Use a 64-bit Node and pass electron or the Lite executable')
const count = Number(args.find((arg) => arg.startsWith('--launches='))?.slice(11) ?? 50)
if (!Number.isSafeInteger(count) || count < 1) throw Error('Invalid --launches')
const repeats = args.includes('--startup') && !args.includes('--smoke') ? count : 1
const compare = args.find((arg) => arg.startsWith('--compare='))?.slice(10)
const reuse = args.includes('--reuse')
const gpuComparison = args.includes('--gpu-comparison')
const electronComparison = args.includes('--electron-comparison')
const previous = args.find((arg) => arg.startsWith('--previous-lite='))?.slice('--previous-lite='.length)
const matrix = gpuComparison || electronComparison || !!previous
const frames = matrix || args.includes('--frames')
if (args.includes('--controller') && (target === 'electron' || !args.includes('--startup') || frames || compare))
  throw Error('Use --controller with a single Lite executable and --startup without --frames')
if (frames && !args.includes('--startup')) throw Error('Use --frames with --startup')
if (args.includes('--timing') && !frames) throw Error('Use --timing with --startup --frames')
if (
  matrix &&
  (target === 'electron' ||
    [gpuComparison, electronComparison, previous].filter(Boolean).length > 1 ||
    compare ||
    args.some((arg) => arg.startsWith('--variant=')) ||
    args.some((arg) => ['--software', '--hardware', '--layers', '--graphics', '--verify'].includes(arg)))
)
  throw Error('Use a Lite executable with --startup and one comparison mode')
if ((compare || reuse) && !args.includes('--startup')) throw Error('Use --startup with --compare or --reuse')
let targets = compare ? [target, compare] : [target]
if (gpuComparison) targets = ['hardware', 'software', 'electron']
if (electronComparison) targets = ['baseline', 'spinner', 'software', 'limit', 'lite']
if (previous) targets = ['previous', 'lite', 'electron']
const profiles = new Map()
if (reuse) for (const key of targets) profiles.set(key, await mkdtemp(resolve('.test-lite-perf-')))
try {
  for (let trial = 1; trial <= repeats; trial++) {
    for (const key of targets) await measure(key, trial)
    if (matrix) targets.push(targets.shift())
    else targets.reverse()
  }
} finally {
  for (const dir of profiles.values()) await cleanup(dir)
}

async function cleanup(dir) {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}

async function measure(key, trial) {
  const electron = electronComparison ? key !== 'lite' : key === 'electron'
  const exe = key === 'previous' && previous ? previous : matrix && !electron ? target : key
  const variant = matrix ? key : exe === target ? 'primary' : 'comparison'
  const dir = profiles.get(key) ?? (await mkdtemp(resolve('.test-lite-perf-')))
  const env = { ...process.env, TIMELINE_PERF_DIR: dir }
  if (reuse && !electron) env.WEBVIEW2_USER_DATA_FOLDER = resolve(dir, 'webview')
  const start = performance.now()
  const app = spawn(
    resolve(electron ? 'node_modules/electron/dist/electron.exe' : exe),
    [
      ...(electron
        ? ['tests/tile-perf.cjs', '--test-deck', '--test-native-visibility', '--external']
        : ['--perf']),
      ...args.filter((arg) => !arg.startsWith('--previous-lite=')),
      ...(previous ? ['--frames'] : []),
      ...(electronComparison ? ['--frames', electron ? '--variant=' + key : '--software'] : []),
      ...(gpuComparison && !electron ? ['--' + key] : []),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'], env },
  )
  const exited = once(app, 'close')
  let before, ready, probe, transition, warmup
  for await (const line of createInterface({ input: app.stdout })) {
    if (!line.startsWith('{')) continue
    const row = JSON.parse(line)
    if (row.type === 'start' || row.type === 'sample') row.at ??= new Date().toISOString()
    if (row.type === 'probe') {
      const started = performance.now()
      if (row.measured) snapshot(app.pid)
      probe = { measured: row.measured, snapshotMs: performance.now() - started }
      continue
    }
    if (row.type === 'resume' && probe) {
      Object.assign(row, probe)
      probe = undefined
    }
    if (row.type === 'timing') {
      // Sample after both frames so the diagnostic cannot delay the measured endpoints.
      Object.assign(row, { trial, variant, navigationMs: performance.now() - start - row.age })
    }
    if (row.type === 'layer') {
      const current = snapshot(app.pid, row.layer === 'window')
      Object.assign(row, summarize(current, current))
    }
    if (row.type === 'ready')
      Object.assign(row, {
        launchMs: performance.now() - start,
        trial,
        variant,
        reuse,
      })
    if (frames && row.type === 'ready') {
      ready = row
      continue
    }
    if (frames && row.type === 'frames') {
      if (!ready) throw Error('Missing ready event')
      ready.framesMs = performance.now() - start
      console.log(JSON.stringify(ready))
      ready = null
      continue
    }
    if (row.type === 'warmup') warmup = snapshot(app.pid)
    if (row.type === 'transition') {
      transition = { start: performance.now(), before: snapshot(app.pid) }
      if (warmup) {
        console.log(JSON.stringify({
          type: 'warmed',
          ...summarize(warmup, transition.before),
          before: Object.fromEntries(warmup),
          after: Object.fromEntries(transition.before),
        }))
        warmup = undefined
      }
      continue
    }
    if (row.type === 'start') {
      const start = performance.now()
      before = snapshot(app.pid)
      if (transition) {
        row.transition = { durationMs: start - transition.start, ...summarize(transition.before, before) }
        transition = undefined
      }
    }
    if (row.type === 'sample') {
      const after = snapshot(app.pid)
      Object.assign(row, summarize(before, after), {
        before: Object.fromEntries(before),
        after: Object.fromEntries(after),
      })
    }
    console.log(JSON.stringify(row))
  }
  const [code] = await exited
  if (!reuse) await cleanup(dir)
  if (code !== 0) throw Error('Benchmark exited with ' + code)
  if (frames && ready !== null) throw Error('Missing frame measurement')
}
