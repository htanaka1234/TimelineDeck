const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { app, BrowserWindow, ipcMain, powerMonitor, screen, session, webContents } = require('electron')
const {
  initialState,
  register,
  makeColumn,
  defaults,
  id,
  queryUrl,
  validState,
} = require('@timelinedeck/core/model')

// No Playwright focus emulation: measure the page lifecycle in real guest renderers.
const dir = fs.mkdtempSync(path.resolve('.test-mac-occlusion-'))
const profile = { id: id(), handle: 'occlusion', name: 'Test', badge: 'T', color: '#3388cc' }
const state = register(initialState(), profile)
const sides = ['left', 'right']
const columns = sides.map((side) =>
  makeColumn(profile, 'url', { ...defaults, width: 320, refreshSeconds: 5 }, queryUrl(side, true)),
)
state.decks[0].columns = columns
// Match setAlwaysOnTop below so a mismatch notice cannot temporarily shorten the guest clips.
state.decks[0].alwaysOnTop = true
state.prefs.idleMinutes = 0
assert.ok(validState(state), 'The native visibility fixture must be valid persisted settings')
fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify(initialState()))
app.setPath('userData', dir)
app.getAppPath = () => process.cwd()
const requests = { left: 0, right: 0 }
const loads = { left: 0, right: 0 }
app.whenReady().then(() => {
  session.fromPartition('persist:deck-' + profile.id).protocol.handle('https', (request) => {
    const url = new URL(request.url)
    if (url.hostname !== 'x.com') return new Response('', { status: 403 })
    const side = url.searchParams.get('q')
    if (!sides.includes(side)) return new Response('', { status: 404 })
    if (url.pathname === '/fixture/refresh') {
      requests[side]++
      return new Response('refreshed')
    }
    loads[side]++
    return new Response(
      '<!doctype html><main data-testid="primaryColumn" style="height:3000px">' +
        '<article data-testid="tweet"><a href="/fixture/status/123"><time>Starting post</time></a></article></main>',
      { headers: { 'Content-Type': 'text/html' } },
    )
  })
})
const checkPausedScans = process.argv.includes('--check-paused-scans')
const addon = require.resolve(path.resolve('node_modules/.cache/timelinedeck', process.arch, 'mac-window.node'))
const native = require(addon)
let scans = 0
if (checkPausedScans) {
  // N-API exports are read-only. Count the app's calls, keeping fixture probes on the original binding.
  require.cache[addon].exports = {
    primaryButtonDown: native.primaryButtonDown,
    scan(...args) {
      scans++
      return native.scan(...args)
    },
  }
}
require('../dist/main.cjs')

const offer = (guest) =>
  guest.executeJavaScript(
    '(() => {' +
      "document.querySelector('[data-test-notice]')?.remove();" +
      "const button = document.querySelector('main').appendChild(document.createElement('button'));" +
      "button.dataset.testNotice = 'true';" +
      "button.textContent = 'Show new posts';" +
      "button.onclick = () => { button.remove(); fetch('/fixture/refresh' + location.search) };" +
      '})()',
  )

async function run() {
  const { until } = await import('./windows.mjs')
  const deckFor = () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html'))
  await until(deckFor, 'No test deck')
  const deck = deckFor()
  const { workArea: area } = screen.getPrimaryDisplay()
  deck.unmaximize()
  deck.setBounds({
    x: area.x + 40,
    y: area.y + 45,
    width: Math.min(790, area.width - 80),
    height: Math.min(560, area.height - 90),
  })
  deck.setAlwaysOnTop(true)
  deck.show()
  deck.focus()
  console.log('Native visibility test deck', deck.getBounds(), deck.isVisible())
  const shell = deck.webContents
  await until(
    () => shell.executeJavaScript('!!document.querySelector(".app")').catch(() => false),
    'Deck shell did not boot',
  )
  assert.ok(
    await shell.executeJavaScript('window.deck.capabilities.test.seed(' + JSON.stringify(state) + ')'),
    'Could not seed the two test columns',
  )
  const reloaded = once(shell, 'did-finish-load')
  shell.reload()
  await reloaded
  console.log('Seeded two fixture columns; Quartz snapshot:', native.scan(deck.getNativeWindowHandle()))

  const guest = (i) => webContents.getAllWebContents().find((w) => w.getURL() === columns[i].url && !w.isLoading())
  await until(() => guest(0) && guest(1), 'Guests did not load').catch(async (error) => {
    console.error('Visibility startup', {
      state: await deck.webContents.executeJavaScript(
        '(async()=>{const b = await window.deck.boot(); return {setup:b.info.setup, storageError:b.info.storageError, urls:b.state.decks.flatMap(d=>d.columns.map(c=>c.url))}})()',
      ),
      windows: webContents
        .getAllWebContents()
        .map((wc) => ({ url: wc.getURL(), type: wc.getType(), loading: wc.isLoading() })),
      displays: screen.getAllDisplays().map((d) => d.bounds),
      scan: native.scan(deck.getNativeWindowHandle()),
      content: deck.getContentBounds(),
    })
    throw error
  })
  const [left, right] = [guest(0), guest(1)]
  const events = []
  const config = { left: [], right: [] }
  const leftIPC = []
  ipcMain.on('guest', (event, type, value) => {
    if (
      event.sender.id === left.id &&
      ['refresh-tick', 'auto', 'pointed', 'incremental', 'incremental-dom'].includes(type)
    )
      leftIPC.push([Math.round(performance.now()), type, value])
  })
  for (const [i, wc] of [left, right].entries()) {
    // Observe, never replace, the actual config sent to the guests.
    const send = wc.send.bind(wc)
    wc.send = (channel, ...args) => {
      if (channel === 'config') config[sides[i]].push({ visible: args[0].visible, at: performance.now() })
      if (i === 0 && channel === 'command') leftIPC.push([Math.round(performance.now()), 'command', args[0]])
      send(channel, ...args)
    }
    wc.on('console-message', ({ message }) => {
      if (message === 'freeze' || message === 'resume')
        events.push({ side: sides[i], type: message, at: performance.now() })
    })
    await wc.executeJavaScript(
      'for (const type of ["freeze", "resume"]) document.addEventListener(type, () => console.log(type))',
    )
  }
  const clip = (wc) => deck.contentView.children.find((host) => host.children.some((v) => v.webContents === wc))
  await until(() => [left, right].every((wc) => clip(wc)?.getVisible()), 'Guests did not become visible')
  // Establish that both fixtures can be updated automatically when unobscured.
  await offer(left)
  await offer(right)
  await until(() => requests.left >= 1 && requests.right >= 1, 'Visible guests did not request new posts', 16000)
  assert.deepEqual(events, [], 'An unobscured guest froze')
  await left.executeJavaScript('window.retainedAcrossCover = "same page"')

  const content = deck.getContentBounds()
  const a = clip(left).getBounds()
  const b = clip(right).getBounds()
  assert.ok(a.x < b.x && a.x + a.width <= b.x + 2, 'Expected side-by-side tile clips')
  const overlay = new BrowserWindow({
    x: content.x + a.x - 10,
    y: content.y + a.y - 10,
    width: a.width + 20,
    height: a.height + 20,
    show: false,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#303030',
  })
  const before = { ...requests }
  const leftLoads = loads.left
  try {
    await overlay.loadURL('data:text/html,<body style="background:%23303030">Occluder</body>')
    overlay.setAlwaysOnTop(true, 'modal-panel')
    overlay.show()
    overlay.focus()
    overlay.moveTop()
    const nativeCover = () => native.scan(deck.getNativeWindowHandle(), [overlay.getNativeWindowHandle()])
    const coversLeft = ([x, y, right, bottom]) =>
      x <= content.x + a.x &&
      y <= content.y + a.y &&
      right >= content.x + a.x + a.width &&
      bottom >= content.y + a.y + a.height
    await until(
      () => nativeCover()?.slice(1).some(coversLeft),
      'The native foreground rectangle did not fully cover the left clip',
    ).catch((error) => {
      console.error('Opening cover', { cover: overlay.getBounds(), a, b, content, scan: nativeCover() })
      throw error
    })
    console.log('Native occluder', overlay.getBounds(), 'guest clips', a, b, 'snapshot', nativeCover())
    // The same surface must not obscure the tile when it is an unidentified
    // Chromium helper instead of a registered peer window.
    const helpersOnly = native.scan(deck.getNativeWindowHandle())
    assert.ok(helpersOnly?.length, 'Lost the deck while checking helper surfaces')
    assert.ok(
      !helpersOnly.slice(1).some(coversLeft),
      'An unregistered surface from the deck process hid the left tile',
    )
    await until(() => config.left.at(-1)?.visible === false, 'Quartz did not report the left tile covered')
    const hiddenAt = config.left.at(-1).at
    assert.notEqual(config.right.at(-1)?.visible, false, 'The exposed right tile stopped')
    await offer(left)
    await offer(right)
    await wait(1200)
    assert.deepEqual(events, [], 'The covered left tile froze before the grace period')
    await until(
      () => events.some((e) => e.side === 'left' && e.type === 'freeze'),
      'Covered left tile did not freeze',
    )
    assert.ok(events.find((e) => e.side === 'left').at - hiddenAt >= 2850, 'Left tile froze before three seconds')
    await until(() => requests.right > before.right, 'Exposed right tile did not continue fetching', 16000)
    assert.equal(requests.left, before.left, 'Covered left tile still fetched')
    assert.equal(loads.left, leftLoads, 'Covered left tile navigated')
    assert.deepEqual(
      events.map(({ side, type }) => [side, type]),
      [['left', 'freeze']],
    )

    // Keep part of the cover over the left tile, exposing only a strip.
    // The native renderer must wake without replacing/reloading its document.
    const pointer = screen.getCursorScreenPoint()
    const leftEdge = content.x + a.x
    // Expose the far strip from the pointer: the normal hover guard may
    // intentionally delay auto-refresh if revealing moves a guest under it.
    const exposedAt = performance.now()
    if (pointer.x >= leftEdge && pointer.x <= leftEdge + 55)
      overlay.setSize(a.width - 45, overlay.getBounds().height)
    else overlay.setPosition(leftEdge + 55, overlay.getBounds().y)
    await until(() => config.left.at(-1)?.visible === true, 'Left tile did not see the exposed strip')
    const visibleAt = config.left.find((c) => c.visible && c.at >= exposedAt).at
    console.log('Partial exposure to visible config (ms)', visibleAt - exposedAt)
    await until(() => events.some((e) => e.side === 'left' && e.type === 'resume'), 'Left tile did not resume')
    assert.equal(await left.executeJavaScript('window.retainedAcrossCover'), 'same page')
    // Offer a new item after exposure as well as the one that must not be
    // fetched during coverage. This calls no refresh command; X merely makes
    // a new notice available to the normal scheduler.
    await offer(left)
    await until(() => requests.left > before.left, 'Uncovered left tile did not resume fetching', 16000).catch(
      async (error) => {
        console.error('Resume diagnostics', {
          leftIPC: leftIPC.slice(-45),
          cursor: screen.getCursorScreenPoint(),
          page: await left.executeJavaScript(
            '({scrollY, visible:document.visibilityState, notice:!!document.querySelector("[data-test-notice]")})',
          ),
        })
        throw error
      },
    )
    assert.equal(loads.left, leftLoads, 'Exposing the left tile reloaded its document')
    assert.deepEqual(
      events.map(({ side, type }) => [side, type]),
      [
        ['left', 'freeze'],
        ['left', 'resume'],
      ],
    )
    console.log(
      'Quartz foreground NSWindow: left fetch stopped, froze after 3s and resumed without navigation; right kept fetching',
    )
    if (checkPausedScans) {
      const beforePause = scans
      await until(() => scans > beforePause, 'No live Quartz scans before pause')
      powerMonitor.emit('lock-screen')
      const stopped = scans
      const start = performance.now()
      await wait(30000)
      powerMonitor.emit('suspend')
      powerMonitor.emit('unlock-screen')
      await wait(30000)
      console.log('Simulated lock and suspend', { durationMs: performance.now() - start, scans: scans - stopped })
      assert.equal(scans, stopped, 'Quartz ran while a pause reason was still active')
      powerMonitor.emit('resume')
      assert.ok(scans > stopped, 'No immediate scan on resume')
      const resumed = scans
      await until(() => scans > resumed, 'Polling did not restart')
      console.log('Quartz scanned on resume and continued polling')
    }
  } finally {
    overlay.destroy()
  }
}

setTimeout(() => app.exit(2), checkPausedScans ? 150000 : 70000)
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error, { requests, loads })
    if (process.env.GITHUB_ACTIONS)
      console.error('::error::' + error.message.replaceAll('%', '%25').replaceAll('\n', '%0A'))
    app.exit(1)
  })
