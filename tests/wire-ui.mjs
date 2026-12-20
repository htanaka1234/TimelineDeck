import { until } from './windows.mjs'
import { mediaReceiver } from '@timelinedeck/platform/media-transfer'
import { readFile } from 'node:fs/promises'
// Run the built React UI in a window with no Electron preload.
import { _electron } from 'playwright-core'
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { initialState, makeWebTile } from '@timelinedeck/core/model'
import { RateLimits } from '@timelinedeck/core/refresh'
import { applyChange } from '@timelinedeck/core/workspace'

const dir = await mkdtemp(path.resolve('.test-wire-'))
const app = await _electron.launch({ args: ['.', '--test-deck', '--disable-gpu', '--user-data-dir=' + dir] })
try {
  await app.firstWindow()
  const ready = app.waitForEvent('window')
  await app.evaluate(async ({ BrowserWindow }) => {
    const win = new BrowserWindow({ show: false, width: 1200, webPreferences: { backgroundThrottling: false } })
    await win.loadURL('data:text/html,<title>Wire fixture</title>')
  })
  const page = await ready
  const errors = []
  page.on('pageerror', (e) => {
    console.error(e)
    errors.push(e.message)
  })
  let state = initialState()
  const tile = makeWebTile(350, '', '', 60)
  state.decks[0].columns.push(tile)
  let revision = 1
  let layout
  let web = false
  const commands = []
  const snapshot = () => ({ state, revision, open: [state.active] })
  await page.exposeFunction('sendText', async (text) => {
    const { v, id, kind, method, params, name, payload } = JSON.parse(text)
    assert.equal(v, 1)
    if (!page.url().startsWith('file:')) return
    if (kind === 'event') {
      if (name === 'command') commands.push(payload)
      if (name === 'sync') layout = payload.layout
      return
    }
    const send = (msg) => page.evaluate((text) => window.receiveText(text), JSON.stringify({ v: 1, ...msg }))
    let result = null
    if (method === 'hello') result = { v: 1, capabilities: web ? ['web'] : [] }
    else if (method === 'boot')
      result = {
        ...snapshot(),
        info: { version: '1', arch: 'test', english: true, dark: false, runtime: { name: 'Test', version: '1' } },
        limits: [],
        idle: false,
        avatars: {},
      }
    else if (method === 'change') {
      for (const key of params.clear) params.change.patch[key] = undefined
      state = applyChange(state, params.deck, params.change)
      revision++
      result = snapshot()
      await send({ kind: 'event', name: 'snapshot', payload: result })
    } else if (method === 'panel') await send({ kind: 'event', name: 'panel', payload: params.panel })
    else throw Error(method)
    await send({ kind: 'response', id, result })
  })
  const bundle = await build({
    entryPoints: ['@timelinedeck/core/wire-deck'],
    format: 'iife',
    globalName: 'deckWire',
    bundle: true,
    write: false,
  })
  function start() {
    if (location.protocol !== 'file:') return
    const connected = deckWire
      .connectDeck({
        send: (text) => window.sendText(text),
        subscribe(fn) {
          window.receiveText = fn
          return () => delete window.receiveText
        },
      })
      .then(({ client, close }) => {
        window.deck = client
        window.addEventListener('pagehide', close)
        return client
      })
    window.deck = { boot: () => connected.then((client) => client.boot()) }
  }
  await page.addInitScript({ content: bundle.outputFiles[0].text + ';(' + start.toString() + ')()' })
  await page.goto(pathToFileURL(path.resolve('dist/index.html')).href)
  await page.locator('.app').waitFor({ timeout: 4000 })
  await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 0 }))
  await page.locator('.settings-body').waitFor({ timeout: 4000 })
  assert.equal(await page.getByText('Extensions', { exact: true }).count(), 0)
  await page.keyboard.press('Escape')
  await page.locator('.settings-body').waitFor({ state: 'detached', timeout: 4000 })
  await page.evaluate(
    ({ deck, id }) => window.deck.change(deck, { type: 'edit-column', id, patch: { width: 355 } }),
    { deck: state.active, id: tile.id },
  )
  await page.reload()
  await page.locator('.app').waitFor({ timeout: 6000 })
  assert.equal(state.decks[0].columns.find((c) => c.id === tile.id).width, 355)
  assert.ok(layout && !layout.mounts.some((m) => m.key === tile.id))
  await page.keyboard.press('Control+5')
  await page.keyboard.press('F5')
  await page.evaluate(() => window.deck.boot())
  assert.ok(!commands.some((command) => command.key === tile.id))
  web = true
  await page.reload()
  await until(() => layout?.mounts.some((m) => m.key === tile.id), 'Supported web tile was not restored')
  await page.evaluate(() => window.deck.panel({ mode: 'settings', page: 0 }))
  await page.locator('.settings-body').waitFor({ timeout: 4000 })
  await until(() => layout?.mounts.length === 0, 'Native tile remained above inline settings')
  await page.keyboard.press('Escape')
  await until(() => layout?.mounts.some((m) => m.key === tile.id), 'Closing inline settings lost the tile')
  assert.deepEqual(errors, [])
  const guest = await build({
    entryPoints: ['@timelinedeck/core/wire-guest'],
    format: 'iife',
    globalName: 'guestWire',
    bundle: true,
    write: false,
  })
  const observer = await build({
    entryPoints: ['@timelinedeck/guest/observe'],
    format: 'iife',
    globalName: 'observer',
    bundle: true,
    write: false,
  })
  const limits = new RateLimits()
  const key = 'profile/HomeTimeline'
  const reports = []
  const saved = new Map()
  const receiver = mediaReceiver(async (path, format) => {
    saved.set(format, await readFile(path, 'base64'))
    return 'ok'
  })
  await page.exposeFunction('guestText', async (text) => {
    const { kind, method, params, name, payload } = JSON.parse(text)
    if (kind === 'event' && name === 'rate') {
      reports.push(payload)
      limits.observePage(key, 1, payload, Date.now())
      return
    }
    if (method === 'hello') return { v: 1, capabilities: ['pageRates', 'saveMedia'] }
    return receiver.receive(method ?? name, params ?? payload)
  })
  let requests = 0
  await page.route('https://x.com/**', (route) => {
    if (route.request().isNavigationRequest())
      return route.fulfill({ contentType: 'text/html', body: '<title>Timeline</title>' })
    requests++
    return route.fulfill({
      status: requests === 2 ? 429 : 200,
      body: '{}',
      headers:
        requests === 1
          ? {
              'x-rate-limit-limit': '50',
              'x-rate-limit-remaining': '45',
              'x-rate-limit-reset': String(Math.floor(Date.now() / 1000) + 120),
            }
          : {},
    })
  })
  await page.goto('https://x.com/home')
  await page.addScriptTag({ content: observer.outputFiles[0].text })
  await page.addScriptTag({ content: guest.outputFiles[0].text })
  await page.evaluate(async () => {
    const url = '/i/api/graphql/fixture/HomeTimeline'
    let receive
    const connection = await guestWire.connectGuest(
      {
        subscribe(fn) {
          receive = fn
          return () => {
            receive = undefined
          }
        },
        async send(text) {
          const result = await window.guestText(text)
          const { id } = JSON.parse(text)
          if (id) receive?.(JSON.stringify({ v: 1, kind: 'response', id, result }))
        },
      },
      { mainFrame: window === top, url: location.href },
    )
    const stop = observer.observeTimeline(connection.reportRate)
    await fetch(url)
    await new Promise((resolve) => {
      const xhr = new XMLHttpRequest()
      xhr.open('GET', url)
      xhr.onload = resolve
      xhr.send()
    })
    await fetch(url)
    stop()
    await fetch(url)
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    document.body.append(canvas)
    const stream = canvas.captureStream(5)
    const videoPreview = document.createElement('video')
    videoPreview.muted = true
    videoPreview.srcObject = stream
    document.body.append(videoPreview)
    ctx.fillRect(0, 0, 640, 360)
    await videoPreview.play()
    const mimeType = 'video/mp4;codecs=vp9'
    const recorder = new MediaRecorder(stream, { mimeType })
    const chunks = []
    let failure
    recorder.onerror = (e) => (failure = e.error.message)
    recorder.ondataavailable = (e) => chunks.push(e.data)
    const done = new Promise((resolve) => (recorder.onstop = resolve))
    recorder.start()
    for (let i = 0; i < 36; i++) {
      ctx.fillStyle = i % 2 ? 'orange' : 'blue'
      ctx.fillRect(0, 0, 640, 360)
      stream.getVideoTracks()[0].requestFrame()
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    recorder.stop()
    await done

    if (failure) throw Error(mimeType + ' ' + failure)
    stream.getTracks().forEach((track) => track.stop())
    const png = await new Promise((resolve) => canvas.toBlob(resolve))
    for (const [format, blob] of [
      ['png', png],
      ['mp4', new Blob(chunks)],
    ]) {
      const result = await connection.host.saveMedia({ format, bytes: await blob.arrayBuffer() })
      if (result !== 'ok')
        throw Error(
          format + ' transfer failed, bytes ' + blob.size + ' ' + mimeType + ' ' + chunks.map((x) => x.size),
        )
    }
    connection.close()
  })
  await receiver.close()
  assert.deepEqual(
    await page.evaluate(
      async ([png, mp4]) => {
        const image = new Image()
        image.src = 'data:image/png;base64,' + png
        await image.decode()
        const video = document.createElement('video')
        video.muted = true
        video.src = 'data:video/mp4;base64,' + mp4
        await video.play()
        return [image.width, image.height, video.videoWidth, video.videoHeight]
      },
      [saved.get('png'), saved.get('mp4')],
    ),
    [640, 360, 640, 360],
  )
  console.log('Transferred PNG decoded and MP4 played at source size')
  assert.equal(requests, 4)
  assert.deepEqual(
    reports.map((r) => r.status),
    [200, 429, 200],
  )
  assert.equal(limits.readings(Date.now())[0].remaining, 45)
  assert.equal(limits.take(key, 1, Date.now()), false)
  assert.equal(limits.take(key, 1, Date.now() + 61000), true)
  assert.deepEqual(errors, [])
  console.log('Fetch and XHR reported once, headerless 429 paused automatic refresh')
  console.log('JSON deck opened settings, retained edits and skipped unsupported web mounts')
} finally {
  await app.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
