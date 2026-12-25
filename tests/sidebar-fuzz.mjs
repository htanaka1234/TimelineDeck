import { executablePath } from './executable.mjs'
import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import koffi from 'koffi'
import { paintHiddenWindow, setIdleSeconds } from './windows.mjs'
import { defaults, initialState, id, makeColumn, register } from '@timelinedeck/core/model'
import { setTimeout as wait } from 'node:timers/promises'
const seconds = +(process.argv.find((a) => a.startsWith('--seconds='))?.slice(10) ?? 45)
let seed = +(process.argv.find((a) => a.startsWith('--seed='))?.slice(7) ?? 1)
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
const pick = (...a) => a[Math.floor(rnd() * a.length)]
let move
if (process.platform === 'win32') {
  const u = koffi.load('user32.dll')
  const set = u.func('int SetCursorPos(int x, int y)')
  move = (x, y) => set(Math.round(x), Math.round(y))
} else {
  const X = koffi.load('libX11.so.6'), T = koffi.load('libXtst.so.6')
  const d = X.func('void *XOpenDisplay(const char *)')(null)
  const f = T.func('int XTestFakeMotionEvent(void *, int, int, int, unsigned long)')
  const flush = X.func('int XFlush(void *)')
  move = (x, y) => { f(d, -1, Math.round(x), Math.round(y), 0); flush(d) }
}
const air = process.argv.find((a) => a.startsWith('--air='))?.slice(6)
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const W = 900, H = 640, OX = 100, OY = 60
let app, page
if (air) {
  const { spawn, execFileSync } = await import('node:child_process')
  const { targets, connect, until } = await import('./spa/devtools.mjs')
  const port = 9333
  const child = spawn(air, ['--fixture', '--columns=4'], { env: { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port }, stdio: 'inherit' })
  const list = () => targets(port).catch(() => [])
  let last = []
  const target = await until(async () => { last = await list(); for (const t of last.filter((t) => t.type === 'page')) { const c = await connect(t.webSocketDebuggerUrl); if (await c.evaluate("!!document.querySelector('.app .drawer-zone')").catch(() => false)) return c; c.close() } }, 'No Air shell', 60000).catch((e) => { console.log(last.map((t) => t.url)); throw e })
  page = { evaluate: (f, a) => target.evaluate(`(${f})(${JSON.stringify(a)})`) }
  const u = koffi.load('user32.dll')
  const hwnd = BigInt(execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${child.pid}).MainWindowHandle.ToInt64()`]).toString().trim())
  console.log('hwnd', hwnd)
  u.func('int SetWindowPos(void *, intptr_t, int, int, int, int, uint32_t)')(hwnd, -1, OX, OY, W, H, 0x40)
  await wait(1500)
  const pt = Buffer.alloc(8), rc = Buffer.alloc(16)
  u.func('int ClientToScreen(void *, _Inout_ int32_t *)')(hwnd, pt)
  u.func('int GetClientRect(void *, _Out_ int32_t *)')(hwnd, rc)
  console.log('client origin', pt.readInt32LE(0), pt.readInt32LE(4), 'size', rc.readInt32LE(8), rc.readInt32LE(12))
  app = { close: () => child.kill() }
} else {
  const dir = await mkdtemp(path.resolve('.test-fuzz-'))
  app = await _electron.launch({ executablePath, args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + dir], env })
}
try {
  if (!air) {
  await setIdleSeconds(app, 0)
  page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  await app.evaluate(({ app }) => {
    app.on('session-created', (s) => s.protocol.handle('https', () => new Response(
      '<!doctype html><title>T</title><style>body{height:9000px;background:linear-gradient(red,blue)}</style><main><div data-testid="primaryColumn"><article data-testid="tweet">hello</article></div></main>',
      { headers: { 'content-type': 'text/html' } })))
  })
  const profile = { id: id(), handle: 'heads', name: 'Test', badge: 'T', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.decks[0].columns = [0, 1, 2].map(() => makeColumn(profile, 'home', { ...defaults, width: 330 }))
  await page.evaluate((s) => window.deck.capabilities.test.seed(s), state)
  await page.reload()
  await page.waitForSelector('.web')
  await app.evaluate((_, b) => { const w = globalThis.testDeck; w.show(); w.setAlwaysOnTop(true); w.setBounds(b); w.focus() }, { x: OX, y: OY, width: W, height: H })
  }
  const options = (patch) => page.evaluate(async (patch) => {
    const { state } = await window.deck.boot()
    return window.deck.change(state.active, { type: 'window', patch })
  }, patch)
  console.log('options', await options({ pinSidebar: false, narrowSidebar: false }))
  move(OX + 600, OY + 400)
  await wait(2500)
  await page.evaluate(() => {
    window.log = []
    const add = (s) => { log.push(Math.round(performance.now()) + ' ' + s); if (log.length > 400) log.splice(0, 200) }
    window.add = add
    const n = (e) => e?.className?.baseVal ?? e?.className ?? e?.nodeName ?? null
    for (const t of ['pointerover', 'pointerout', 'pointermove', 'focusin', 'focusout'])
      document.addEventListener(t, (e) => add(`${t} ${e.clientX},${e.clientY} ${n(e.target)} rel=${n(e.relatedTarget)}`), true)
    window.addEventListener('blur', () => add('BLUR'))
    window.deck.onSignal((e) => /edge|caption|sidebar/.test(e.type) && add('signal ' + e.type + ' ' + e.value))
    new MutationObserver(() => { const o = !!document.querySelector('#navigation'); if (o !== window.was) add('NAV ' + (window.was = o)) }).observe(document.body, { subtree: true, childList: true })
  })
  let n = 0, opened = 0
  const stuck = {}
  const mode = { narrow: false }
  let [cx, cy] = [600, 400]
  const go = async (x, y, step, ms) => {
    const [sx, sy] = [cx, cy], len = Math.hypot(x - sx, y - sy), k = Math.max(1, Math.ceil(len / step))
    for (let i = 1; i <= k; i++) { cx = sx + ((x - sx) * i) / k; cy = sy + ((y - sy) * i) / k; move(OX + cx, OY + cy); await wait(ms) }
  }
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    n++
    if (n % 12 === 0) { mode.narrow = !mode.narrow; await options({ narrowSidebar: mode.narrow }); await wait(300) }
    const y = pick(48, 52, 60, 200, 400, 620, 634)
    const start = pick([400, y], [-60, y], [100, 15], [100, H + 40], [600, 300])
    await go(...start, 400, 5)
    await wait(pick(0, 60, 400))
    const step = pick(3, 15, 60, 150), ms = pick(4, 8, 16)
    const edge = pick(2, 6, 8, 10, 12, 14)
    await go(edge, y, step, ms)
    await wait(pick(0, 10, 30, 60, 120, 250, 450))
    if (rnd() < 0.5) { await go(pick(20, 100, 180, 200, 210), pick(y, 70, 300, 600), pick(5, 30, 120), ms); await wait(pick(0, 30, 80, 200, 340)) }
    const exit = pick(...Array(5).fill(0).map(() => ['edge-left', 3, y, -50, y]), ['left', -50, y], ['left', -50, y], ['X', 500, pick(y, 300)], ['left', -50, pick(y, 300)], ['top', pick(20, 100, 180), pick(15, -30)], ['bottom', pick(20, 100, 180), H + 40], ['edge-left', 3, y, -50, y], ['X-title', 400, 52], ['X-near', 250, 300])
    const s2 = pick(4, 12, 20, 80, 300), m2 = pick(3, 8, 16)
    for (let i = 1; i < exit.length; i += 2) await go(exit[i], exit[i + 1], s2, m2)
    await wait(800)
    const r = await page.evaluate(() => ({ open: !!document.querySelector('#navigation:not(.narrow)'), hover: !!document.querySelector('.drawer-zone:hover'), log: log.splice(0) }))
    if (r.log.some((l) => /NAV true/.test(l))) opened++
    if (r.open) {
      const key = exit[0] + (mode.narrow ? '/narrow' : '') + ' hover=' + r.hover
      stuck[key] = (stuck[key] ?? 0) + 1
      if (stuck[key] <= 2) console.log(`STUCK #${n} ${key} start=${start} y=${y} edge=${edge} step=${step}/${ms} exit=${exit} ${s2}/${m2}\n   ` + r.log.slice(-22).join('\n   '))
      await go(600, 300, 400, 5); await go(500, 350, 20, 8); await wait(700)
      const still = await page.evaluate(() => { const o = !!document.querySelector('#navigation:not(.narrow)'); dispatchEvent(new Event('blur')); log.length = 0; return o })
      if (still) stuck['still after moving in X: ' + key] = (stuck['still after moving in X: ' + key] ?? 0) + 1
      await wait(200)
    }
  }
  console.log('trials', n, 'opened', opened, 'stuck', stuck)
} finally { await app.close() }
