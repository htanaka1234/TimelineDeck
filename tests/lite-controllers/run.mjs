import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

async function readTrace(file) {
  for (let i = 0; ; i++) {
    try {
      return JSON.parse(await readFile(file, 'utf8')).traceEvents
    } catch (err) {
      if (i >= 100 || (!(err instanceof SyntaxError) && !['ENOENT', 'EBUSY'].includes(err.code))) throw err
      await delay(100)
    }
  }
}

const exe = resolve('tests/lite-controllers/bin/Release/net10.0-windows10.0.19041.0/win-x64/publish/Controllers.exe')
const trace = process.argv.includes('--trace')
const count = Number(process.argv[2] ?? 15)
assert.ok(Number.isInteger(count) && count > 0)
for (let trial = 1; trial <= count; trial++) {
  const modes = process.argv.includes('--sizes') ? ['one', 'tiny', 'padding'] : ['one', 'three']
  const offset = (trial - 1) % modes.length
  for (const mode of modes.slice(offset).concat(modes.slice(0, offset))) {
    const id = randomUUID()
    const dir = join(tmpdir(), 'TimelineDeck-STA-' + id)
    await mkdir(dir)
    try {
      const file = join(dir, 'events.json')
      const env = { ...process.env }
      if (trace) env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS =
        '--trace-startup=edge_webview,views,browser --trace-startup-duration=3 ' +
        '--trace-startup-format=json --trace-startup-file="' + file + '"'
      const { stdout } = await promisify(execFile)(exe, [id, mode], { timeout: 20000, env })
      const tiles = stdout.trim().split(/\r?\n/).slice(1).map((line) => {
        const [name, , ...times] = line.split(',')
        assert.equal(name, mode)
        const [request, created, registered] = times.map(Number)
        assert.ok(request >= 0 && created >= request && registered >= created)
        return { request, created, registered }
      })
      assert.equal(tiles.length, 3)
      const report = { trial, mode, tiles }
      if (trace) {
        const events = await readTrace(file)
        const thread = events.find((e) => e.name === 'thread_name' && e.args.name === 'CrBrowserMain')
        const work = events.filter((e) => ['CreateWebView2MinimalWindow', 'WebView2_AddScriptToExecuteOnDocumentCreated'].includes(e.name))
          .sort((a, b) => a.ts - b.ts)
        assert.equal(work.length, 9)
        const batch = work.slice(-6)
        report.events = batch.map((e) => ({
          work: e.name.startsWith('Create') ? 'window' : 'script',
          main: e.pid === thread.pid && e.tid === thread.tid,
          at: (e.ts - batch[0].ts) / 1000, ms: e.dur / 1000,
        }))
      }
      console.log(JSON.stringify(report))
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 })
    }
  }
}
