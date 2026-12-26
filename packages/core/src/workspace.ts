import { displayOptions, overridesOf, setOverrides, type Values } from './inheritance.ts'
import {
  editTile,
  equalize,
  fixed,
  matchPair,
  placeTile,
  removeTiles,
  restoreTile,
  stacks,
  validHeight,
  type Drop,
  type TileHeight,
} from './tiles.ts'
import type { WordList, WordRule } from './words.ts'
import {
  deckOptionKeys,
  demo,
  initialDeckOptions,
  makeWebTile,
  tileDefaults,
  move,
  register,
  removeProfile,
  savedSearch,
  savedSearchLimit,
  searchesFor,
  webUrl,
  xUrl,
  type Column,
  type Deck,
  type DeckOptions,
  type LinkPriority,
  type Preferences,
  type Profile,
  type State,
} from './model.ts'

export function deckOptions(deck: DeckOptions): Required<DeckOptions> {
  return { alwaysOnTop: !!deck.alwaysOnTop, pinSidebar: !!deck.pinSidebar, narrowSidebar: !!deck.narrowSidebar }
}

// Match the rail and the smallest-window breakpoint in style.css. A pinned
// wide rail takes 17% of the window, clamped to 204–240 CSS pixels.
export function minimumWidth(deck: Pick<Deck, 'columns'> & DeckOptions, prefs: Preferences) {
  const { narrowSidebar, pinSidebar } = deckOptions(deck)
  const column = deck.columns[0]?.width || (prefs.widePostText ? 262 : 310)
  if (narrowSidebar) return column + 56
  if (!pinSidebar) return column + 12
  return Math.max(column + 204, Math.min(column + 240, Math.ceil((column * 100) / 83)))
}

export function accountTileOverrides(state: State, profile: string) {
  return state.decks.flatMap((deck) =>
    deck.columns.flatMap((tile) => {
      if (tile.profile !== profile || tile.kind === 'web') return []
      const { active } = overridesOf(tile)
      const images = tile.images ?? active.images
      const filter = tile.filter ?? active.filter
      return images || filter ? [{ deck: deck.id, id: tile.id, images, filter }] : []
    }),
  )
}

export type Change =
  | { type: 'preferences'; patch: Partial<Preferences> }
  | { type: 'window'; patch: DeckOptions }
  | { type: 'register'; profile: Profile }
  | { type: 'remove-profile' | 'default-profile' | 'primary'; id: string }
  | { type: 'profile'; id: string; patch: Partial<Omit<Profile, 'id' | 'searches'>> }
  | { type: 'apply-account-defaults'; id: string; tiles?: ReturnType<typeof accountTileOverrides> }
  | { type: 'restore-account-overrides'; id: string; tiles: ReturnType<typeof accountTileOverrides> }
  | { type: 'save-word'; word: WordRule; list: WordList; tiles?: string[] }
  | { type: 'remove-word'; id: string }
  | { type: 'apply-word'; id: string; enabled: boolean }
  | { type: 'posted'; deck: string; primary: string; profile: string }
  | { type: 'saved-search'; profile: string; previous?: string; url?: string; restoreAt?: number }
  | { type: 'create-deck'; id: string; title: string; primary?: string }
  | { type: 'rename-deck'; id: string; title: string }
  | { type: 'remove-deck'; id: string }
  | { type: 'move-deck'; id: string; to: number }
  | { type: 'add-column'; column: Column; remember?: boolean; below?: string; after?: string }
  | { type: 'edit-column'; id: string; patch: Partial<Omit<Column, 'id' | 'linkPriority'>>; to?: number }
  | { type: 'link-priority'; id: string; level: LinkPriority }
  | { type: 'place-tile'; id: string; drop: Drop }
  | { type: 'move-to-deck'; id: string; to: string }
  | { type: 'reset-widths' }
  | { type: 'equalize'; lower?: string }
  | { type: 'resize-tiles'; sizes: { id: string; height: TileHeight }[] }
  | { type: 'move-column'; id: string; to: number }
  | { type: 'remove-column'; id: string; keepDeck?: boolean }
  // Puts a closed tile back. `before` is the deck's tiles just before it was closed.
  | { type: 'restore-column'; id: string; before: Column[] }

function editSearch(state: State, profile: string, url?: string, previous?: string, restoreAt?: number): State {
  const list = searchesFor(state, profile)
  if (previous && !list.includes(previous)) return state
  const rest = previous ? list.filter((u) => u !== previous) : list
  const normalized = url && xUrl(url)
  if (url && !normalized) return state
  let searches = rest
  if (normalized && restoreAt !== undefined) {
    if (list.includes(normalized)) return state
    if (list.length >= savedSearchLimit) throw Error('Saved search limit reached')
    searches = list.toSpliced(restoreAt, 0, normalized)
  } else if (normalized) searches = savedSearch(normalized, rest)
  if (url && searches === rest) return state
  if (!state.profiles.length && profile === demo.id) return { ...state, searches }
  return { ...state, profiles: state.profiles.map((p) => (p.id === profile ? { ...p, searches } : p)) }
}

function removeDeck(state: State, id: string): State {
  const decks = state.decks.filter((d) => d.id !== id)
  if (!decks.length) throw Error('Cannot remove the last deck')
  return { ...state, decks, active: state.active === id ? decks[0].id : state.active }
}

function removeColumn(state: State, deck: Deck, id: string, keepDeck = false): State {
  if (!deck.columns.some((c) => c.id === id)) return state
  const columns = removeTiles(deck.columns, (c) => c.id === id)
  if (!keepDeck && !columns.length && state.decks.length > 1) return removeDeck(state, deck.id)
  return { ...state, decks: state.decks.map((d) => (d.id === deck.id ? { ...d, columns } : d)) }
}

function enableWord(state: State, id: string, enabled: (tile: Column) => boolean): State {
  return {
    ...state,
    decks: state.decks.map((d) => ({
      ...d,
      columns: d.columns.map((c) => {
        if (c.kind === 'web') return c
        const ids = c.wordIds ?? []
        const enable = enabled(c)
        if (ids.includes(id) === enable) return c
        return { ...c, wordIds: enable ? [...ids, id] : ids.filter((key) => key !== id) }
      }),
    })),
  }
}

export function transferTile(
  state: State,
  source: string,
  id: string,
  destination: { type: 'deck'; id: string; drop?: Drop } | { type: 'new'; id: string; title: string },
): State {
  const origin = state.decks.find((d) => d.id === source)
  const tile = origin?.columns.find((c) => c.id === id)
  if (!origin || !tile || source === destination.id) return state
  const target = state.decks.find((d) => d.id === destination.id)
  const keepsDeckLinks =
    tile.linkPriority === 'deck' &&
    target?.columns.some((c) => c.linkPriority === 'deck' && c.profile === tile.profile)
  const detached = {
    ...tile,
    stack: undefined,
    height: fixed(tile) ? tile.height : undefined,
    linkPriority: keepsDeckLinks ? undefined : tile.linkPriority,
  }
  let decks: Deck[]
  if (destination.type === 'new') {
    if (target) return state
    decks = [
      ...state.decks,
      {
        id: destination.id,
        title: destination.title,
        primary: state.profiles.some((p) => p.id === tile.profile) ? tile.profile : origin.primary,
        ...initialDeckOptions,
        columns: [detached],
      },
    ]
  } else {
    if (!target || target.columns.some((c) => c.id === id)) return state
    const { drop } = destination
    if (drop && !target.columns.some((c) => c.id === drop.target)) return state
    const appended = [...target.columns, detached]
    const columns = drop ? placeTile(appended, id, drop) : appended
    decks = state.decks.map((d) => (d === target ? { ...d, columns } : d))
  }
  return removeColumn({ ...state, decks, active: destination.id }, origin, id)
}

function syncLayouts(state: State): State {
  const base = state.prefs.defaults
  const accounts = new Map(state.profiles.map((p) => [p.id, tileDefaults(base, p)]))
  return {
    ...state,
    decks: state.decks.map((deck) => ({
      ...deck,
      columns: stacks(deck.columns).flatMap((group) => {
        const sizes = group.map((c) => {
          const inherited = accounts.get(c.profile) ?? base
          const { display, refreshSeconds } = overridesOf(c).active
          return {
            ...displayOptions(display ?? inherited),
            refreshSeconds: refreshSeconds ?? inherited.refreshSeconds,
          }
        })
        // Stacked tiles share one width. A custom width must not enable the other tiles' display sections.
        const custom = group.findIndex((c) => overridesOf(c).active.display !== undefined)
        const width = sizes[Math.max(0, custom)].width
        return group.map((c, i) => ({ ...c, ...sizes[i], width }))
      }),
    })),
  }
}

function setLocal(tile: Column, patch: Partial<Column>) {
  const next: Values = {}
  if (patch.refreshSeconds !== undefined) next.refreshSeconds = patch.refreshSeconds
  if (
    patch.width !== undefined ||
    patch.sidebar !== undefined ||
    patch.composer !== undefined ||
    patch.header !== undefined
  )
    next.display = displayOptions({ ...tile, ...patch })
  return setOverrides(overridesOf(tile), next)
}

// Apply each command to the latest committed state, never to a renderer's copy.
// The main process supplies the originating deck, even for detached editors.
export function applyChange(state: State, target: string, change: Change): State {
  const deck = state.decks.find((d) => d.id === target)
  if (!deck) throw Error('Unknown deck')
  const edit = (patch: Partial<Deck>, id = target) => ({
    ...state,
    decks: state.decks.map((d) => (d.id === id ? { ...d, ...patch } : d)),
  })
  const { columns } = deck
  switch (change.type) {
    case 'preferences': {
      const next = { ...state, prefs: { ...state.prefs, ...change.patch } }
      return change.patch.defaults ? syncLayouts(next) : next
    }
    case 'window':
      if (Object.keys(change.patch).some((key) => !deckOptionKeys.includes(key as keyof DeckOptions)))
        throw Error('Unknown deck option')
      return edit(change.patch)
    case 'primary':
      return edit({ primary: change.id, lastPoster: undefined })
    case 'posted': {
      const origin = state.decks.find((d) => d.id === change.deck)
      if (!origin || origin.primary !== change.primary) return state
      return edit(
        { lastPoster: state.prefs.reset || change.profile === origin.primary ? undefined : change.profile },
        origin.id,
      )
    }
    case 'register':
      return register(state, change.profile)
    case 'remove-profile':
      return removeProfile(state, change.id)
    case 'default-profile':
      return { ...state, primary: change.id }
    case 'profile': {
      const next = {
        ...state,
        profiles: state.profiles.map((p) => (p.id === change.id ? { ...p, ...change.patch } : p)),
      }
      return syncLayouts(next)
    }
    case 'apply-account-defaults':
    case 'restore-account-overrides': {
      const tiles = change.tiles ?? accountTileOverrides(state, change.id)
      const selected = new Map(tiles.map((tile) => [tile.id, tile]))
      return {
        ...state,
        decks: state.decks.map((deck) => ({
          ...deck,
          columns: deck.columns.map((tile) => {
            const before = selected.get(tile.id)
            if (!before || tile.profile !== change.id || tile.kind === 'web') return tile
            const overrides = overridesOf(tile)
            if (change.type === 'restore-account-overrides') {
              // Keep edits made in another window since the defaults were applied.
              const patch: Values = {}
              if (!tile.images && !overrides.active.images && before.images) patch.images = before.images
              if (!tile.filter && !overrides.active.filter && before.filter) patch.filter = before.filter
              return { ...tile, overrides: setOverrides(overrides, patch) }
            }
            const { images, filter, ...active } = overrides.active
            return { ...tile, images: undefined, filter: undefined, overrides: { active, paused: {} } }
          }),
        })),
      }
    }
    case 'save-word': {
      const words = state.prefs[change.list] ?? []
      const next = words.some((w) => w.id === change.word.id)
        ? words.map((w) => (w.id === change.word.id ? change.word : w))
        : [...words, change.word]
      const saved = { ...state, prefs: { ...state.prefs, [change.list]: next } }
      const { tiles } = change
      if (!tiles && !change.word.everywhere) return saved
      return enableWord(saved, change.word.id, (c) => !!change.word.everywhere || !!tiles?.includes(c.id))
    }
    case 'remove-word':
    case 'apply-word': {
      const { id } = change
      const list = state.prefs.allowedWords?.some((w) => w.id === id) ? 'allowedWords' : 'blockedWords'
      const words = state.prefs[list]
      if (!words?.some((w) => w.id === id)) return state
      const enable = change.type === 'apply-word' && change.enabled
      const next =
        change.type === 'remove-word'
          ? words.filter((w) => w.id !== id)
          : words.map((w) => {
              if (w.id !== id || !!w.everywhere === enable) return w
              const { everywhere: _, ...word } = w
              return enable ? { ...word, everywhere: true } : word
            })
      return enableWord({ ...state, prefs: { ...state.prefs, [list]: next } }, id, () => enable)
    }
    case 'saved-search':
      return editSearch(state, change.profile, change.url, change.previous, change.restoreAt)
    case 'create-deck':
      if (change.primary && !state.profiles.some((p) => p.id === change.primary)) throw Error('Unknown account')
      return {
        ...state,
        decks: [
          ...state.decks,
          {
            id: change.id,
            title: change.title,
            primary: change.primary || state.primary,
            ...initialDeckOptions,
            columns: [],
          },
        ],
      }
    case 'rename-deck':
      return edit({ title: change.title }, change.id)
    case 'move-deck':
      return {
        ...state,
        decks: move(
          state.decks,
          state.decks.findIndex((d) => d.id === change.id),
          change.to,
        ),
      }
    case 'remove-deck':
      return removeDeck(state, change.id)
    case 'add-column': {
      const { linkPriority, ...column } = change.column
      const words = [...(state.prefs.blockedWords ?? []), ...(state.prefs.allowedWords ?? [])]
      const everywhere = words.filter((w) => w.everywhere).map((w) => w.id)
      // A duplicated tile keeps its own choice of words.
      const wordIds = column.wordIds ?? (column.kind !== 'web' && everywhere.length ? everywhere : undefined)
      const tile = { ...column, ...(wordIds && { wordIds }), stack: undefined, height: undefined }
      const appended = [...columns, tile]
      const drop: Drop | undefined = change.below
        ? { target: change.below, side: 'below' }
        : change.after
          ? { target: change.after, side: 'after' }
          : undefined
      let next = edit({ columns: drop ? placeTile(appended, tile.id, drop) : appended })
      if (linkPriority) next = setLinkPriority(next, target, tile.id, linkPriority)
      return change.remember ? editSearch(next, tile.profile, tile.url) : next
    }
    case 'edit-column': {
      // Only link-priority keeps each level unique.
      const { linkPriority: _, ...patch } = change.patch as Partial<Column>
      const tile = columns.find((c) => c.id === change.id)
      if (!tile) return state
      if (
        !patch.overrides &&
        (patch.refreshSeconds !== undefined ||
          patch.width !== undefined ||
          patch.sidebar !== undefined ||
          patch.composer !== undefined ||
          patch.header !== undefined)
      )
        patch.overrides = setLocal(tile, patch)
      let changed = editTile(columns, change.id, patch)
      const width = patch.overrides?.active.display?.width
      if (tile.stack && width !== undefined && width !== tile.width) {
        changed = changed.map((c) =>
          c.stack === tile.stack && c.id !== tile.id && overridesOf(c).active.display
            ? { ...c, overrides: setLocal(c, { width }) }
            : c,
        )
      }
      const edited = edit({ columns: changed })
      const next = patch.overrides || patch.profile !== undefined ? syncLayouts(edited) : edited
      return change.to === undefined
        ? next
        : applyChange(next, target, { type: 'move-column', id: change.id, to: change.to })
    }
    case 'link-priority':
      return setLinkPriority(state, target, change.id, change.level)
    case 'place-tile':
      return edit({ columns: placeTile(columns, change.id, change.drop) })
    case 'move-to-deck': {
      const next = transferTile(state, target, change.id, { type: 'deck', id: change.to })
      // Moving the last tile removes its deck. Otherwise stay in the current one.
      return next.decks.some((d) => d.id === state.active) ? { ...next, active: state.active } : next
    }
    case 'reset-widths':
      return edit({
        columns: columns.map((column) => ({ ...column, width: 0, overrides: setLocal(column, { width: 0 }) })),
      })
    case 'equalize':
      return edit({ columns: change.lower ? matchPair(columns, change.lower) : equalize(columns) })
    case 'resize-tiles': {
      const { sizes } = change
      const group = stacks(columns).find((g) => g[0].id === sizes[0]?.id)
      if (
        !group ||
        group.length !== sizes.length ||
        !group.every(
          (t, i) =>
            t.id === sizes[i].id &&
            validHeight(sizes[i].height) &&
            (t.height?.unit ?? '%') === sizes[i].height?.unit,
        )
      )
        return state
      const heights = new Map(sizes.map((s) => [s.id, s.height]))
      return edit({ columns: columns.map((t) => (heights.has(t.id) ? { ...t, height: heights.get(t.id) } : t)) })
    }
    case 'move-column': {
      const from = columns.findIndex((t) => t.id === change.id)
      const dest = columns[change.to]
      if (from < 0 || !dest || from === change.to) return state
      const side = dest.stack ? (from < change.to ? 'below' : 'above') : from < change.to ? 'after' : 'before'
      return edit({ columns: placeTile(columns, change.id, { target: dest.id, side }) })
    }
    case 'remove-column':
      return removeColumn(state, deck, change.id, change.keepDeck)
    case 'restore-column': {
      const tile = change.before.find((c) => c.id === change.id)
      if (!tile || state.decks.some((d) => d.columns.some((c) => c.id === tile.id))) return state
      const known = !tile.profile || tile.profile === demo.id || state.profiles.some((p) => p.id === tile.profile)
      if (!known) return state
      const { linkPriority, ...rest } = tile
      const before = change.before.map((c) => (c === tile ? rest : c))
      const next = edit({ columns: restoreTile(columns, before, tile.id) })
      return syncLayouts(linkPriority ? setLinkPriority(next, target, tile.id, linkPriority) : next)
    }
    default:
      throw Error('Unknown change')
  }
}

export function linkTarget(state: State, deck: string, profile = '') {
  for (const d of state.decks) {
    const tile = d.columns.find((c) => c.kind === 'web' && c.profile === profile && c.linkPriority === 'all')
    if (tile) return { deck: d.id, tile }
  }
  const tile = state.decks
    .find((d) => d.id === deck)
    ?.columns.find((c) => c.kind === 'web' && c.profile === profile && c.linkPriority === 'deck')
  return tile && { deck, tile }
}

export function effectiveLinkPriority(state: State, column: Column): LinkPriority {
  const level = column.kind === 'web' ? (column.linkPriority ?? 'normal') : 'normal'
  if (level !== 'deck') return level
  return state.decks.some((d) =>
    d.columns.some((c) => c.kind === 'web' && c.profile === column.profile && c.linkPriority === 'all'),
  )
    ? 'normal'
    : level
}

export const nextLinkPriority = (level: LinkPriority = 'normal'): LinkPriority =>
  level === 'normal' ? 'deck' : level === 'deck' ? 'all' : 'normal'

function setLinkPriority(state: State, deck: string, id: string, level: LinkPriority): State {
  const selected = state.decks.find((d) => d.id === deck)?.columns.find((c) => c.id === id && c.kind === 'web')
  if (!selected) return state
  const set = (c: Column, next: LinkPriority): Column => {
    const { linkPriority: _, ...rest } = c
    return next === 'normal' ? rest : { ...rest, linkPriority: next }
  }
  return {
    ...state,
    decks: state.decks.map((d) => ({
      ...d,
      columns: d.columns.map((c, _, columns) => {
        if (c === selected) return set(c, level)
        if (c.profile !== selected.profile) return c
        if (level === 'deck' && d.id === deck && c.linkPriority === 'deck') return set(c, 'normal')
        if (level !== 'all' || c.linkPriority !== 'all') return c
        const deckTile = columns.some(
          (t) => t !== selected && t.profile === c.profile && t.linkPriority === 'deck',
        )
        return set(c, deckTile ? 'normal' : 'deck')
      }),
    })),
  }
}

export type LinkDestination =
  | { type: 'preferred' | 'web'; shift?: boolean; tile?: string }
  | { type: 'external' }
  | { type: 'adjacent'; tile?: string }
  | { type: 'deck'; id: string; tile?: string }

export function planLink(
  state: State,
  source: string,
  raw: string,
  profile?: string,
  destination: LinkDestination = { type: 'preferred' },
) {
  const url = typeof raw === 'string' && webUrl(raw)?.href
  const origin = state.decks.find((d) => d.id === source)
  if (!url || !origin) return
  if (destination.type === 'external') return { url, profile: origin.primary }
  // A link tile takes links that name no other destination. With an external browser preferred,
  // only links the user sends to a browser tile reach it.
  const web = state.prefs.preferredBrowser === 'web'
  const sourceTile = destination.tile
  const from = origin.columns.find((c) => c.id === sourceTile)
  const account = from?.profile ?? profile
  const owner = state.profiles.find((p) => p.id === account)
  const webProfile = owner?.id ?? ''
  const unchosen = (destination.type === 'web' || (destination.type === 'preferred' && web)) && !destination.shift
  const target = unchosen && linkTarget(state, source, webProfile)
  if (target) {
    const change: Change = { type: 'edit-column', id: target.tile.id, patch: { url } }
    return { url, deck: target.deck, tile: target.tile.id, change }
  }
  if (destination.type === 'preferred' && state.prefs.preferredBrowser !== 'web') {
    return { url, profile: destination.shift && from?.kind === 'web' ? origin.primary : profile }
  }
  if (
    (destination.type === 'preferred' || destination.type === 'web') &&
    destination.shift &&
    state.prefs.preferredBrowser === 'web'
  )
    destination = { type: 'adjacent', tile: destination.tile }

  const deck = destination.type === 'deck' ? state.decks.find((d) => d.id === destination.id) : origin
  if (!deck) return
  // Without a link tile, the new tile becomes this deck's link tile when browser tiles are preferred.
  const { width, refreshSeconds } = tileDefaults(state.prefs.defaults, owner)
  const tile: Column = {
    ...makeWebTile(width, url, webProfile, refreshSeconds),
    ...(unchosen && web && { linkPriority: 'deck' }),
  }
  const change: Change = {
    type: 'add-column',
    column: tile,
    after: destination.type === 'adjacent' ? destination.tile : undefined,
  }
  return { url, deck: deck.id, tile: tile.id, change }
}
