import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { targets } from './devtools.mjs'

// Every request of either app, including browser component updates, ends at the
// local server. Nothing can reach the real X while a benchmark is running.
export function browserSwitches({ port, spki }, debugPort) {
  return [
    `--host-resolver-rules="MAP * 127.0.0.1:${port}, EXCLUDE 127.0.0.1"`,
    `--ignore-certificate-errors-spki-list=${spki}`,
    '--disable-quic',
    '--no-proxy-server',
    `--remote-debugging-port=${debugPort}`,
  ]
}

// Both apps restore the same decks and window bounds from their own files.
// Every deck gets its own window, placed at bounds with the same index.
export async function writeProfile(app, dir, state, bounds) {
  await mkdir(dir, { recursive: true })
  const open = state.decks.map((deck) => deck.id)
  const place = (convert) => Object.fromEntries(open.map((id, index) => [id, convert(bounds[index])]))
  if (app === 'air') {
    const positions = place((box) => ({ bounds: box, maximized: false }))
    await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
    await writeFile(join(dir, 'positions.json'), JSON.stringify({ open, positions }))
  } else {
    const positions = place((box) => ({ ...box, maximized: false }))
    await writeFile(join(dir, 'deck.json'), JSON.stringify(state))
    await writeFile(join(dir, 'window.json'), JSON.stringify({ open, positions }))
  }
}

export function launch(app, executable, dir, switches) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.WEBVIEW2_USER_DATA_FOLDER
  let args
  if (app === 'air') {
    args = [...executable.args, '--data-dir=' + dir]
    env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = switches.join(' ')
  } else {
    // A packaged app is an executable. A directory is a checkout started by the development Electron.
    args = [...executable.args, '--user-data-dir=' + dir, ...switches.map((value) => value.replaceAll('"', ''))]
  }
  const child = spawn(executable.file, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => (output = (output + data).slice(-8000)))
  const closed = once(child, 'close')
  return {
    pid: child.pid,
    closed,
    exited: () => child.exitCode !== null || child.signalCode !== null,
    output: () => output,
  }
}

export async function executables(options) {
  const apps = {}
  if (options.air) apps.air = { file: resolve(options.air), args: [] }
  if (options.electron) {
    // A checkout directory is started with the development Electron.
    const { default: development } = options.electron === '.' ? await import('electron') : {}
    apps.electron = development
      ? { file: development, args: [resolve('.'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] }
      : { file: resolve(options.electron), args: [] }
  }
  return apps
}

export const tiles = async (port) =>
  (await targets(port)).filter((t) => t.type === 'page' && /^https:\/\/x\.com\//.test(t.url))

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await new Promise((done) => probe.once('listening', done))
  const { port } = probe.address()
  await new Promise((done) => probe.close(done))
  return port
}

export async function startApp(app, executable, dir, server, extra = []) {
  const debugPort = await freePort()
  const launched = Date.now()
  const child = launch(app, executable, dir, [...browserSwitches(server, debugPort), ...extra])
  if (!child.pid) await child.closed
  return { process: child, debugPort, launched }
}

export async function stop(app) {
  if (!app.exited()) {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/pid', String(app.pid), '/t', '/f'], { stdio: 'ignore' })
    else process.kill(app.pid)
  }
  await app.closed
  await wait(2000)
}
