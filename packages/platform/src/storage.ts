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

export function prepareStorage(paths: StoragePaths, installDir: string): StoragePaths {
  function resolve(value: string) {
    if (typeof value !== 'string' || !path.isAbsolute(value) || (isWindows && !/^[a-z]:[\\/]/i.test(value)))
      throw Error('Expected an absolute directory')
    const dir = path.resolve(value)
    const relative = path.relative(installDir, dir)
    if (dir === path.parse(dir).root || (!path.isAbsolute(relative) && !/^\.\.(?:[\\/]|$)/.test(relative)))
      throw Error('Choose a data directory outside the installation')
    if (isWindows && !/^[a-z]:\\[^:*?"<>|]+$/i.test(dir)) throw Error('Expected a local Windows directory')
    return dir
  }
  const storage = { profile: resolve(paths.profile), session: resolve(paths.session) }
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
