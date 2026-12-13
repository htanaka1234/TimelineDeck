import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { initialPrefs, validState, type State, type StoragePaths } from './model.ts'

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

function legacySeconds(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw Error('Invalid refresh interval')
  return minutes * 60
}

// The location of deck.json is independent of both Electron paths.
export function readSettings(file: string, fallback: StoragePaths) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  if (raw?.prefs && typeof raw.prefs === 'object') {
    const { zoomImage, zoomVideo, overlay, auto, interval, ...prefs } = raw.prefs
    if (!('mediaViewer' in prefs) && [zoomImage, zoomVideo, overlay].every((v) => typeof v === 'boolean'))
      prefs.mediaViewer = zoomImage || zoomVideo || overlay || prefs.download
    if (prefs.defaults && !('refreshSeconds' in prefs.defaults)) {
      if (typeof auto !== 'boolean' || !Number.isInteger(interval) || interval < 5 || interval > 3600)
        throw Error('Invalid home refresh settings')
      const { minutes, ...display } = prefs.defaults
      prefs.defaults = {
        ...display,
        refreshSeconds: legacySeconds(minutes) || initialPrefs.defaults.refreshSeconds,
      }
      for (const deck of raw.decks) {
        for (const column of deck.columns) {
          const seconds = legacySeconds(column.minutes)
          // Home used two independent timers. Keep the shorter active interval.
          column.refreshSeconds =
            auto && new URL(column.url).pathname === '/home' ? Math.min(interval, seconds || interval) : seconds
          delete column.minutes
        }
      }
    }
    raw.prefs = {
      alwaysOnTop: false,
      widePostText: true,
      hideAds: false,
      idleMinutes: initialPrefs.idleMinutes,
      rateReservePercent: initialPrefs.rateReservePercent,
      defaultSnoozedTopics: [],
      ...prefs,
    }
  }
  if (Array.isArray(raw?.decks)) {
    // Earlier 1.0 alphas stored these per deck. They now apply to every deck,
    // so keep what the active deck showed.
    const active = raw.decks.find((d: { id?: unknown }) => d?.id === raw.active) ?? raw.decks[0]
    if (raw.prefs && typeof raw.prefs === 'object')
      for (const key of ['alwaysOnTop', 'pinSidebar', 'narrowSidebar'] as const) {
        if (typeof active?.[key] === 'boolean') raw.prefs[key] = active[key]
      }
    for (const deck of raw.decks) {
      if (deck && typeof deck === 'object') {
        delete deck.alwaysOnTop
        delete deck.pinSidebar
        delete deck.narrowSidebar
      }
    }
    // Older files shared one primary and one last-used posting account.
    for (const deck of raw.decks) {
      if (!Object.hasOwn(deck, 'primary')) {
        deck.primary = raw.primary
        if (deck.id === raw.active && raw.last && raw.last !== raw.primary) deck.lastPoster = raw.last
      }
    }
    delete raw.last
  }
  if (!validState(raw)) throw Error('Invalid TimelineDeck settings')
  if (raw.profiles.length && raw.searches.length) {
    for (const profile of raw.profiles) profile.searches ??= [...raw.searches]
    raw.searches = []
  }
  const { storage, ...state } = raw
  if (storage !== undefined && (typeof storage?.profile !== 'string' || typeof storage?.session !== 'string'))
    throw Error('Invalid storage paths')
  return { state: state as State, storage: (storage ?? fallback) as StoragePaths, hasStorage: !!storage }
}

export function prepareStorage(paths: StoragePaths, installDir: string): StoragePaths {
  function resolve(value: string) {
    if (
      typeof value !== 'string' ||
      !path.isAbsolute(value) ||
      (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(value))
    )
      throw Error('Expected an absolute directory')
    const dir = path.resolve(value)
    const relative = path.relative(installDir, dir)
    if (dir === path.parse(dir).root || (!path.isAbsolute(relative) && !/^\.\.(?:[\\/]|$)/.test(relative)))
      throw Error('Choose a data directory outside the installation')
    if (process.platform === 'win32' && !/^[a-z]:\\[^:*?"<>|]+$/i.test(dir))
      throw Error('Expected a local Windows directory')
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
