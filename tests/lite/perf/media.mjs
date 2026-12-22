import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { build } from 'esbuild'

const dir = await mkdtemp(resolve('.test-lite-perf-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const output = resolve(dir, 'result.mp4')
const expected = Buffer.alloc(32 * 1024 * 1024)
for (let i = 0; i < expected.length; i++) expected[i] = i % 251
let app
try {
  await writeFile(resolve(dir, 'fixture.html'), '<!doctype html><title>Media transfer</title>')
  await build({
    stdin: {
      resolveDir: process.cwd(),
      contents: `
        import { contextBridge, ipcRenderer } from 'electron'
        import { openWire } from '@timelinedeck/core/wire'
        import { saveWireMedia } from '@timelinedeck/core/wire-media'
        const wire = openWire({
          send(text) { ipcRenderer.send('wire-media', text) },
          subscribe(fn) {
            const receive = (_, text) => fn(text)
            ipcRenderer.on('wire-media', receive)
            return () => ipcRenderer.off('wire-media', receive)
          },
        })
        const bytes = new Uint8Array(32 * 1024 * 1024)
        for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
        contextBridge.exposeInMainWorld('measure', async () => {
          const start = performance.now()
          const result = await saveWireMedia(wire, {format:'mp4', bytes: bytes.buffer})
          return {result, ms: performance.now() - start}
        })
      `,
    },
    bundle: true,
    external: ['electron'],
    outfile: resolve(dir, 'preload.cjs'),
  })
  await build({
    entryPoints: ['@timelinedeck/platform/media-transfer'],
    platform: 'node',
    bundle: true,
    outfile: resolve(dir, 'receiver.cjs'),
  })
  app = await _electron.launch({ args: ['.', '--test-deck', '--disable-gpu', '--user-data-dir=' + dir], env })
  await app.firstWindow()
  const ready = app.waitForEvent('window')
  await app.evaluate(
    async ({ BrowserWindow }, { dir, output }) => {
      const { mediaReceiver } = process.mainModule.require(dir + '/receiver.cjs')
      const { copyFile } = process.mainModule.require('node:fs/promises')
      const win = new BrowserWindow({
        show: false,
        webPreferences: { preload: dir + '/preload.cjs', backgroundThrottling: false },
      })
      const receiver = mediaReceiver(async (path, format) => {
        if (format !== 'mp4') return 'error'
        await copyFile(path, output)
        return 'ok'
      })
      win.webContents.ipc.on('wire-media', async (event, text) => {
        const { id, method, params } = JSON.parse(text)
        if (!['media.begin', 'media.chunk', 'media.commit'].includes(method)) return
        const result = await receiver.receive(method, params)
        event.reply('wire-media', JSON.stringify({ v: 1, kind: 'response', id, result }))
      })
      win.on('closed', () => receiver.close())
      await win.loadFile(dir + '/fixture.html')
    },
    { dir, output },
  )
  const page = await ready
  const samples = []
  for (let i = 0; i <= 50; i++) {
    const { result, ms } = await page.evaluate(() => window.measure())
    assert.equal(result, 'ok')
    assert.ok(expected.equals(await readFile(output)))
    await rm(output)
    if (i) samples.push(ms)
  }
  console.log(
    JSON.stringify({ type: 'media', target: 'electron', samples, p95: samples.toSorted((a, b) => a - b)[47] }),
  )
} finally {
  await app?.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
