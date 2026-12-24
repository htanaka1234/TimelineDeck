import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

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
export async function writeProfile(app, dir, state, bounds) {
  await mkdir(dir, { recursive: true })
  const { active } = state
  const { x, y, width, height } = bounds
  if (app === 'air') {
    await writeFile(join(dir, 'accounts.json'), JSON.stringify({ state, retired: [], cleanup: [] }))
    const positions = { [active]: { bounds: { x, y, width, height }, maximized: false } }
    await writeFile(join(dir, 'positions.json'), JSON.stringify({ open: [active], positions }))
  } else {
    await writeFile(join(dir, 'deck.json'), JSON.stringify(state))
    const positions = { [active]: { x, y, width, height, maximized: false } }
    await writeFile(join(dir, 'window.json'), JSON.stringify({ open: [active], positions }))
  }
}

export function launch(app, executable, dir, switches) {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.WEBVIEW2_USER_DATA_FOLDER
  let args
  if (app === 'air') {
    args = ['--data-dir=' + dir]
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
