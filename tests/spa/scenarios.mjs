import { initialPrefs, initialState, makeColumn, queryUrl, register, x } from '../../packages/core/src/model.ts'

// One account per deck. Home and Notifications are there unless a preset turns them off.
export const presets = {
  // The app alone, to separate its own cost from the cost of the tiles.
  empty: { decks: 1, home: 0, notifications: 0, messages: 0, bookmarks: 0, lists: 0, searches: 0 },
  light: { decks: 1, messages: 0, bookmarks: 0, lists: 2, searches: 0 },
  standard: { decks: 2, messages: 0, bookmarks: 1, lists: 3, searches: 1 },
  heavy: { decks: 3, messages: 1, bookmarks: 1, lists: 4, searches: 2 },
}
const queries = ['#写真部', 'TimelineDeck']

export function buildState(
  { decks, home = 1, notifications = 1, messages, bookmarks, lists, searches },
  refreshSeconds,
) {
  let state = initialState()
  const defaults = { ...initialPrefs.defaults, ...(refreshSeconds !== undefined && { refreshSeconds }) }
  // A long run without input must not put the tiles to sleep. The published
  // results were measured without the GPU, and --hardware overrides that.
  state.prefs = { ...state.prefs, defaults, idleMinutes: 0, hardwareAcceleration: false }
  const colors = ['#248bf8', '#f8248b', '#24b36b']
  for (let i = 0; i < decks; i++) {
    const profile = { id: uuid(1, i), name: 'Bench ' + (i + 1), handle: 'bench', badge: 'B', color: colors[i % 3] }
    state = register(state, profile)
  }
  state.decks = state.profiles.map((profile, i) => {
    const tile = (kind, url) => makeColumn(profile, kind, defaults, url)
    const columns = []
    if (home) columns.push(tile('home'))
    if (notifications) columns.push(tile('notifications'))
    if (messages) columns.push(tile('messages'))
    if (bookmarks) columns.push(tile('bookmarks'))
    // Accounts follow different lists, but the same number of them.
    for (let n = 0; n < lists; n++) columns.push(tile('lists', `${x}/i/lists/${1000 + i * 10 + n}`))
    for (let n = 0; n < searches; n++)
      columns.push(tile('search', queryUrl(queries[n % 2] + (n > 1 ? n : ''), true)))
    columns.forEach((column, n) => (column.id = uuid(3 + i, n)))
    return { ...state.decks[0], id: uuid(2, i), primary: profile.id, columns }
  })
  state.active = state.decks[0].id
  return state
}

// Stable IDs make both apps restore byte-identical settings on every run.
const uuid = (group, index) =>
  `${String(group).padStart(8, '0')}-0000-4000-8000-${String(index).padStart(12, '0')}`

// Covered windows pause their tiles, so split the screen into one row per deck.
export function rows({ x: left, y: top, width, height }, count) {
  const row = Math.floor(height / count)
  if (row < 320) throw Error('Each deck window needs a height of at least 320')
  return Array.from({ length: count }, (_, i) => ({ x: left, y: top + row * i, width, height: row }))
}
