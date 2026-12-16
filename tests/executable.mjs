import path from 'node:path'

export const macBundle = path.resolve('out', 'TimelineDeck-darwin-' + process.arch, 'TimelineDeck.app')
export const macBinary = path.join('Contents', 'MacOS', 'TimelineDeck')

function packaged() {
  if (process.platform === 'darwin') return path.join(macBundle, macBinary)
  if (process.platform === 'win32') return path.resolve('out/TimelineDeck-win32-x64/TimelineDeck.exe')
  throw Error('No packaged test target for ' + process.platform)
}

// Never fall back to development Electron when testing a distribution.
export const executablePath = process.argv.includes('--packaged') ? packaged() : undefined
