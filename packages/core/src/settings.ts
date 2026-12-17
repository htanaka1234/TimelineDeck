import { initialPrefs, validState, type State, type StoragePaths } from './model.ts'

function legacySeconds(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw Error('Invalid refresh interval')
  return minutes * 60
}

export function parseSettings(text: string, fallback: StoragePaths) {
  const raw = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (raw?.prefs && typeof raw.prefs === 'object') {
    // outsideCompose and outsideTime opened the composer and timestamps externally until 1.0.0-alpha.8.
    const { zoomImage, zoomVideo, overlay, auto, interval, outsideCompose, outsideTime, ...prefs } = raw.prefs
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
      activateOnScroll: initialPrefs.activateOnScroll,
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
