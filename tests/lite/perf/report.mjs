import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { requestWindows } from './metrics.mjs'

function quantile(values, fraction) {
  if (!values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  if (fraction === 0.5 && sorted.length % 2 === 0)
    return (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
  return sorted[Math.ceil(fraction * sorted.length) - 1]
}

function storageReport(rows) {
  const electron = rows.filter((r) => r.target === 'electron' && r.trial > 0)
  const lite = rows
    .filter((r) => r.target === 'lite' && r.trial > 0)
    .map(({ trial, ms, stages: t }) => {
      // Native stages use the host clock. Only ms starts at the settings read.
      const parts = {
        prepare: t.request - t.settings,
        controller: t.controller - t.request,
        document: t.document - t.controller,
        render: ms - (t.document - t.settings),
      }
      assert.ok(
        Object.values(parts).every((v) => Number.isFinite(v) && v >= 0),
        'Invalid Lite trial ' + trial,
      )
      // Older traces may lack process creation timestamps. Never fill missing stages with zero.
      const starts = [t.request, t.startBrowser, t.startGpu, t.startRenderer, t.controller]
      const startup = starts.every((v, i) => Number.isFinite(v) && (!i || v >= starts[i - 1]))
        ? {
            requestToBrowser: t.startBrowser - t.request,
            browserToGpu: t.startGpu - t.startBrowser,
            gpuToRenderer: t.startRenderer - t.startGpu,
            rendererToController: t.controller - t.startRenderer,
          }
        : null
      return { trial, ms, ...parts, startup }
    })
  assert.ok(lite.length && electron.length === lite.length, 'Expected a paired storage trace')
  for (const [i, row] of electron.entries()) {
    assert.ok(row.trial === i + 1 && lite[i].trial === row.trial, 'Missing or out-of-order trial')
    assert.ok(Number.isFinite(row.ms) && row.ms > 0, 'Invalid Electron trial ' + row.trial)
  }
  const electronP95 = quantile(
    electron.map((r) => r.ms),
    0.95,
  )
  const liteP95 = quantile(
    lite.map((r) => r.ms),
    0.95,
  )
  const limit = electronP95 * 1.1
  // Use the actual slow trial. Independent phase percentiles are not additive.
  const p95Trial = lite.find((r) => r.ms === liteP95)
  const median = (group) => {
    const startup = group.map((r) => r.startup).filter(Boolean)
    const medians = (items, keys) =>
      Object.fromEntries(
        keys.map((key) => [
          key,
          quantile(
            items.map((r) => r[key]),
            0.5,
          ),
        ]),
      )
    return {
      ...medians(group, ['ms', 'prepare', 'controller', 'document', 'render']),
      startup: { samples: startup.length, ...medians(startup, Object.keys(startup[0] ?? {})) },
    }
  }
  return {
    samples: lite.length,
    electronP95,
    limit,
    liteP95,
    passed: liteP95 <= limit,
    p95Trial,
    afterElectron: median(lite.filter((r) => r.trial % 2)),
    consecutive: median(lite.filter((r) => !(r.trial % 2))),
  }
}

function report(path) {
  const rows = readFileSync(path, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
  if (rows.some((r) => r.target === 'lite' && r.stages)) return storageReport(rows)
  if (rows.some((r) => r.target === 'lite' && r.samples)) throw new Error('Run storage.mjs with --trace')
  const probe = rows.filter((r) => r.type === 'sample' && Number.isInteger(r.spinners))
  if (probe.length) {
    const roles = rows.find((r) => r.type === 'roles')
    const totals = {}
    for (const row of probe) {
      assert.deepEqual(row.changed, [])
      assert.equal(row.hiddenRequests, 0)
      assert.equal(row.fetchingColumns, 2)
      const group = (totals[row.spinners] ??= { durationMs: 0, requests: 0, cpuMs: 0, cycles: 0 })
      for (const field of ['durationMs', 'requests', 'cpuMs', 'cycles']) group[field] += row[field]
      for (const role of ['shell', 'gpu']) {
        const id = Object.keys(row.before).find((key) => key.startsWith(roles[role] + '@'))
        assert.ok(id, 'Missing ' + role)
        const process = (group[role] ??= { cpuMs: 0, cycles: 0 })
        process.cpuMs += row.after[id].cpuMs - row.before[id].cpuMs
        process.cycles += row.after[id].cycles - row.before[id].cycles
      }
    }
    return { bySpinnerCount: totals }
  }
  const layers = rows.filter((r) => r.type === 'layer')
  if (layers.length && layers.every((r) => r.variant && r.layer === 'ui')) {
    const ui = {}
    for (const variant of new Set(layers.map((r) => r.variant))) {
      const samples = layers.filter((r) => r.variant === variant)
      const mib = (key) =>
        quantile(
          samples.map((r) => r[key]),
          0.5,
        ) / 1048576
      ui[variant] = { n: samples.length, privateMiB: mib('privateBytes'), workingSetMiB: mib('workingSet') }
    }
    return { ui }
  }
  if (layers.length) {
    return {
      layers: layers.map(({ layer, processes, privateBytes }) => ({
        layer,
        processes,
        privateMiB: privateBytes / 1048576,
      })),
    }
  }
  const ready = rows.filter((r) => r.type === 'ready')
  const controllers = rows.filter((r) => r.type === 'controller')
  if (controllers.length) {
    assert.equal(controllers.length, ready.length)
    const elapsed = (end, start) =>
      quantile(
        ready.map(({ stages }) => stages[end] - stages[start]),
        0.5,
      )
    const processStartMs = {}
    for (const kind of ['Browser', 'Gpu', 'Utility', 'Renderer']) {
      const times = controllers.map((r) => r.starts.find((p) => p.kind === kind)?.ms).filter(Number.isFinite)
      processStartMs[kind] = { n: times.length, median: quantile(times, 0.5) }
    }
    return {
      launches: ready.length,
      firstMs: elapsed('controller', 'request'),
      callMs: elapsed('pending', 'request'),
      asyncMs: elapsed('controller', 'pending'),
      secondMs: quantile(
        controllers.map((r) => r.secondMs),
        0.5,
      ),
      processStartMs,
    }
  }
  function startup(trials, field = 'launchMs') {
    const times = trials.map((r) => r[field])
    const median = (values) => quantile(values, 0.5)
    return {
      medianMs: median(times),
      ...(times.length >= 20 && {
        first10Ms: median(times.slice(0, 10)),
        last10Ms: median(times.slice(-10)),
      }),
    }
  }
  const electronComparison = ready.some((r) => r.variant === 'baseline')
  const previous = ready.some((r) => r.variant === 'previous')
  if (previous || electronComparison || ready.some((r) => r.variant === 'hardware')) {
    const result = {}
    let variants = ['hardware', 'software', 'electron']
    if (electronComparison) variants = ['baseline', 'spinner', 'software', 'limit', 'lite']
    if (previous) variants = ['previous', 'lite', 'electron']
    const timings = rows.filter((r) => r.type === 'timing')
    for (const variant of variants) {
      const trials = ready.filter((r) => r.variant === variant)
      assert.equal(trials.length, ready.length / variants.length)
      assert.ok(trials.every((r, i) => r.trial === i + 1 && r.framesMs >= r.launchMs))
      result[variant] = {
        launches: trials.length,
        ...startup(trials),
        p95Ms: quantile(
          trials.map((r) => r.launchMs),
          0.95,
        ),
        frames: {
          ...startup(trials, 'framesMs'),
          p95Ms: quantile(
            trials.map((r) => r.framesMs),
            0.95,
          ),
        },
      }
      if (timings.length) {
        const samples = timings.filter((r) => r.variant === variant)
        assert.equal(samples.length, trials.length)
        assert.ok(samples.every((r, i) => r.trial === trials[i].trial && r.navigationMs < trials[i].launchMs))
        result[variant].page = {
          navigationMs: quantile(
            samples.map((r) => r.navigationMs),
            0.5,
          ),
          interactiveMs: quantile(
            samples.map((r) => r.interactive),
            0.5,
          ),
          navigationToFramesMs: quantile(
            samples.map((r, i) => trials[i].framesMs - r.navigationMs),
            0.5,
          ),
          posts: [...new Set(samples.map((r) => r.posts))],
        }
      }
    }
    return result
  }
  if (ready.some((r) => r.variant === 'comparison')) {
    const primary = ready.filter((r) => r.variant === 'primary')
    const other = new Map(ready.filter((r) => r.variant === 'comparison').map((r) => [r.trial, r]))
    assert.equal(primary.length, other.size)
    const delta = primary.map((r) => other.get(r.trial).launchMs - r.launchMs)
    return {
      pairs: delta.length,
      primaryFaster: delta.filter((d) => d > 0).length,
      medianSavedMs: quantile(delta, 0.5),
      primary: startup(primary),
      comparison: startup([...other.values()]),
      ...(ready.every((r) => r.framesMs >= r.launchMs) && {
        primaryFrames: startup(primary, 'framesMs'),
        comparisonFrames: startup([...other.values()], 'framesMs'),
      }),
      primaryP95Ms: quantile(
        primary.map((r) => r.launchMs),
        0.95,
      ),
      comparisonP95Ms: quantile(
        [...other.values()].map((r) => r.launchMs),
        0.95,
      ),
    }
  }
  const report = {
    launches: ready.length,
    ...startup(ready),
    launchP95Ms: quantile(
      ready.map((r) => r.launchMs),
      0.95,
    ),
    groups: [],
    resume: [],
  }
  if (ready.some((row) => row.framesMs != null)) {
    assert.ok(ready.every((row) => row.framesMs >= row.launchMs))
    report.frames = {
      ...startup(ready, 'framesMs'),
      p95Ms: quantile(
        ready.map((row) => row.framesMs),
        0.95,
      ),
    }
  }
  if (ready.length && ready.every((row) => row.stages)) {
    const durations = ready.map(({ launchMs, stages }) => {
      const result = { outside: launchMs - stages.react }
      let last = 0
      for (const [name, end] of Object.entries(stages)) {
        result[name] = end - last
        last = end
      }
      return result
    })
    report.stages = Object.keys(durations[0]).map((name) => {
      const times = durations.map((row) => row[name])
      return { name, medianMs: quantile(times, 0.5), p95Ms: quantile(times, 0.95) }
    })
  }
  for (const columns of [4, 24]) {
    for (const visible of [columns, 2, 0]) {
      const samples = rows.filter((r) => r.type === 'sample' && r.columns === columns && r.visible === visible)
      if (!samples.length) continue
      for (const row of samples) {
        assert.equal(row.hiddenRequests, 0)
        assert.equal(row.fetchingColumns, visible)
      }
      const median = (key) => quantile(samples.map((r) => r[key]).filter(Number.isFinite), 0.5)
      const cpu = samples.filter((r) => Number.isFinite(r.cpuMs))
      const times = rows.filter((r) => r.type === 'request-times' && r.columns === columns && r.visible === visible)
      const windows = times.length && samples.every((r) => r.durationMs >= 59900)
        ? samples.map((sample) => {
            const tiles = times.filter((r) => r.round === sample.round)
            assert.deepEqual(tiles.map((r) => r.tile), Array.from({ length: visible }, (_, i) => i))
            const counts = tiles.map(requestWindows)
            const total = (key) => counts.reduce((sum, count) => sum + count[key], 0)
            assert.equal(total('steady'), sample.requests)
            return {
              round: sample.round,
              immediate: total('immediate'),
              transition: total('transition'),
              steady: total('steady'),
              everyTileTwelve: counts.every((c) => c.steady === 12),
            }
          })
        : undefined
      report.groups.push({
        columns,
        visible,
        windows,
        n: samples.length,
        validCpu: cpu.length,
        privateMiB: median('privateBytes') / 1048576,
        workingSetMiB: median('workingSet') / 1048576,
        cpuMsPerMinute: quantile(
          cpu.map((r) => (r.cpuMs * 60000) / r.durationMs),
          0.5,
        ),
        millionCyclesPerMinute: quantile(
          cpu.filter((r) => Number.isFinite(r.cycles)).map((r) => (r.cycles * 60000) / r.durationMs / 1e6),
          0.5,
        ),
        requests: median('requests'),
        processes: median('processes'),
      })
    }
    const resumes = rows.filter((r) => r.type === 'resume' && r.columns === columns)
    if (resumes.length)
      report.resume.push({
        columns,
        n: resumes.length,
        frameP95: quantile(resumes.map((r) => r.frameMs).filter(Number.isFinite), 0.95),
        captureP95: quantile(
          resumes.map((r) => r.resumeMs),
          0.95,
        ),
      })
  }
  return report
}
// The L06 gate compares the same work. Refuse smoke runs, partial trials and
// changing process trees instead of treating a missing CPU reading as zero.
function l06(path, resumePath = path) {
  const rows = (file) => readFileSync(file, 'utf8').trim().split(/\r?\n/).map(JSON.parse)
  const deck = rows(path).filter((r) => r.columns === 24 && r.visible === 2)
  const samples = deck.filter((r) => r.type === 'sample')
  const split = deck.some((r) => r.type === 'start' && r.transition)
  const resumes = rows(resumePath).filter((r) => r.type === 'resume' && r.columns === 24 && r.visible === 2)
  assert.deepEqual(
    samples.map((r) => r.round),
    [1, 2, 3, 4, 5],
  )
  assert.deepEqual(
    resumes.map((r) => r.trial),
    Array.from({ length: 50 }, (_, i) => i + 1),
  )
  assert.ok(resumes.every((r) => Number.isFinite(r.frameMs) && r.frameMs > 0))
  for (const r of samples) {
    assert.equal(r.hiddenRequests, 0)
    assert.equal(r.fetchingColumns, 2)
    assert.deepEqual(r.changed, [])
    assert.ok(Number.isFinite(r.cpuMs) && r.durationMs >= 59900 && r.durationMs <= 61000)
    assert.equal(r.requests, 24, 'Repeat the five intervals with 24 requests per minute: ' + path)
    if (split) {
      const times = deck.filter((t) => t.type === 'request-times' && t.round === r.round)
      assert.deepEqual(times.map((t) => t.tile), [0, 1])
      assert.ok(times.every((t) => t.leadMs > 0 && requestWindows(t).steady === 12))
    }
  }
  return {
    split,
    cpuMs: quantile(
      samples.map((r) => (r.cpuMs * 60000) / r.durationMs),
      0.5,
    ),
    frameP95: quantile(
      resumes.map((r) => r.frameMs),
      0.95,
    ),
  }
}

const paths = process.argv.slice(2)
if (paths[0] === '--l06') {
  assert.ok([3, 4].includes(paths.length), 'Use --l06 electron.jsonl lite.jsonl [lite-resume.jsonl]')
  const electron = l06(paths[1])
  const lite = l06(paths[2], paths[3])
  assert.equal(electron.split, lite.split, 'Both runs must use the same transition protocol')
  const cpuPass = lite.cpuMs <= electron.cpuMs * 0.9
  const resumePass = lite.frameP95 <= electron.frameP95 * 1.1
  console.log(JSON.stringify({ electron, lite, cpuPass, resumePass }, null, 2))
  if (!cpuPass || !resumePass) process.exitCode = 1
} else {
  for (const path of paths) console.log(JSON.stringify({ path, ...report(path) }, null, 2))
}
