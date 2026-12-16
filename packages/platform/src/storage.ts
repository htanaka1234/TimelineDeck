import { isWindows } from './native.ts'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { validState, type State, type StoragePaths } from '@timelinedeck/core/model'
import { parseSettings } from '@timelinedeck/core/settings'

// Move only the configuration to the new fixed location. Chromium keeps using
// the same profile and session directories, even for exports without paths.
export function importPreviousSettings(file: string, appData: string) {
  if (file !== path.join(appData, 'TimelineDeck', 'deck.json') || fs.existsSync(file)) return
  const oldDir = path.join(appData, 'My TweetDeck')
  const previous = path.join(oldDir, 'deck.json')
  if (!fs.existsSync(previous)) return
  const { state, storage } = readSettings(previous, { profile: oldDir, session: oldDir })
  writeSettings(file, state, storage)
}

export function readSettings(file: string, fallback: StoragePaths) {
  return parseSettings(fs.readFileSync(file, 'utf8'), fallback)
}

// Electron's Darwin executable is nested at Bundle.app/Contents/MacOS/Binary.
export function storageInstallRoot(executable: string, platform = process.platform) {
  const bin = path.dirname(executable)
  const contents = path.dirname(bin)
  const bundle = path.dirname(contents)
  return platform === 'darwin' &&
    path.basename(bin) === 'MacOS' &&
    path.basename(contents) === 'Contents' &&
    path.extname(bundle).toLowerCase() === '.app'
    ? bundle
    : bin
}

// Check a not-yet-created directory by resolving its deepest existing ancestor.
// A dangling symlink is not a missing ancestor: reject it rather than creating through it.
function canonicalDirectory(dir: string): string {
  try {
    fs.lstatSync(dir)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    const parent = path.dirname(dir)
    if (parent === dir) throw err
    return path.join(canonicalDirectory(parent), path.basename(dir))
  }
  return fs.realpathSync.native(dir)
}

export function validateStorage(
  paths: StoragePaths,
  installDir: string,
  platform = process.platform,
): StoragePaths {
  // Protect a packaged app on both case-sensitive and default case-insensitive volumes.
  const comparable = (value: string) => (platform === 'darwin' ? value.normalize('NFC').toLowerCase() : value)
  const inside = (parent: string, child: string) => {
    const relative = path.relative(comparable(parent), comparable(child))
    return !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)
  }
  const canonicalInstall = platform === 'darwin' ? canonicalDirectory(installDir) : installDir
  function resolve(value: string) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || (isWindows && !/^[a-z]:[\\/]/i.test(value)))
      throw Error('Expected an absolute directory')
    const dir = path.resolve(value)
    if (
      dir === path.parse(dir).root ||
      inside(installDir, dir) ||
      (platform === 'darwin' && inside(canonicalInstall, canonicalDirectory(dir)))
    )
      throw Error('Choose a data directory outside the installation')
    if (isWindows && !/^[a-z]:\\[^:*?"<>|]+$/i.test(dir)) throw Error('Expected a local Windows directory')
    return dir
  }
  return { profile: resolve(paths.profile), session: resolve(paths.session) }
}

export function prepareStorage(
  paths: StoragePaths,
  installDir: string,
  platform = process.platform,
): StoragePaths {
  const storage = validateStorage(paths, installDir, platform)
  for (const dir of new Set(Object.values(storage))) {
    fs.mkdirSync(dir, { recursive: true })
    const probe = path.join(dir, '.deck-write-' + randomUUID())
    fs.writeFileSync(probe, '', { flag: 'wx' })
    fs.unlinkSync(probe)
  }
  return storage
}

export function writeSettings(file: string, state: State, storage: StoragePaths, backup = false) {
  if (!validState(state)) throw Error('Invalid TimelineDeck settings')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.' + randomUUID() + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify({ ...state, storage }, null, 2), { flag: 'wx' })
  try {
    if (backup && fs.existsSync(file))
      fs.copyFileSync(file, file + '.' + Date.now() + '.bak', fs.constants.COPYFILE_EXCL)
    fs.renameSync(tmp, file)
  } catch (e) {
    fs.unlinkSync(tmp)
    throw e
  }
}
