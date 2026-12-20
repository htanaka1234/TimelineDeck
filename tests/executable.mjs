import { accessSync, constants } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'

export const macBundle = path.resolve('out', 'TimelineDeck-darwin-' + process.arch, 'TimelineDeck.app')
export const macBinary = path.join('Contents', 'MacOS', 'TimelineDeck')

export const linuxBundle = 'TimelineDeck-linux-x64'

export function linuxExecutable(root = 'out') {
  const executable = path.resolve(root, linuxBundle, 'TimelineDeck')
  accessSync(executable, constants.X_OK)
  return executable
}

export function windowsTarget(args = process.argv.slice(2)) {
  const {
    values: { arch = process.arch, launch },
  } = parseArgs({
    args,
    options: { arch: { type: 'string' }, packaged: { type: 'boolean' }, launch: { type: 'boolean' } },
  })
  if (!['x64', 'arm64'].includes(arch)) throw new RangeError('Expected x64 or arm64')
  const bundle = path.resolve('out', 'TimelineDeck-win32-' + arch)
  return { arch, bundle, executable: path.join(bundle, 'TimelineDeck.exe'), launch }
}

function packaged() {
  if (process.platform === 'darwin') return path.join(macBundle, macBinary)
  if (process.platform === 'linux') return linuxExecutable()
  if (process.platform === 'win32') return windowsTarget().executable
  throw Error('No packaged test target for ' + process.platform)
}

// Never fall back to development Electron when testing a distribution.
export const executablePath = process.argv.includes('--packaged') ? packaged() : undefined

// The full macOS run continues after a failed scenario to diagnose independent
// regressions. Expose its stack on the check without swallowing the exception
// or waiting for the rest of the matrix to finish.
if (process.env.GITHUB_ACTIONS && process.platform === 'darwin') {
  process.on('uncaughtExceptionMonitor', (error) => {
    const message = String(error.stack ?? error).slice(0, 2000)
    console.error('::error::' + message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A'))
  })
}
