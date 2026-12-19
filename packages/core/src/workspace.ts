import {
  editTile,
  equalize,
  fixed,
  matchPair,
  placeTile,
  removeTiles,
  stacks,
  validHeight,
  type Drop,
  type TileHeight,
} from './tiles.ts'
import type { WordList, WordRule } from './words.ts'
import {
  demo,
  makeWebTile,
  tileDefaults,
  move,
  register,
  removeProfile,
  savedSearch,
  searchesFor,
  webUrl,
  xUrl,
  type Column,
  type Deck,
  type DeckOptions,
  type ImageOptions,
  type LinkPriority,
  type Preferences,
  type Profile,
  type State,
} from './model.ts'
import type { TimelineFilter } from './filters.ts'

// The window options apply to every deck.
export function deckOptions(prefs: Preferences): Required<DeckOptions> {
  return { alwaysOnTop: prefs.alwaysOnTop, pinSidebar: !!prefs.pinSidebar, narrowSidebar: !!prefs.narrowSidebar }
}

// Match the rail and the smallest-window breakpoint in style.css. A pinned
// wide rail takes 17% of the window, clamped to 204–240 CSS pixels.
export function minimumWidth(deck: Pick<Deck, 'columns'>, prefs: Preferences) {
  const { narrowSidebar, pinSidebar } = deckOptions(prefs)
  const column = deck.columns[0]?.width || (prefs.widePostText ? 262 : 310)
  if (narrowSidebar) return column + 56
  if (!pinSidebar) return column + 12
  return Math.max(column + 204, Math.min(column + 240, Math.ceil((column * 100) / 83)))
}

export type DefaultSection = 'display' | 'refreshSeconds' | 'images' | 'filter' | 'snoozedTopics'

export type Change =
  | { type: 'preferences'; patch: Omit<Partial<Preferences>, keyof DeckOptions> }
  | { type: 'window'; patch: DeckOptions }
  | { type: 'register'; profile: Profile }
  | { type: 'remove-profile' | 'default-profile' | 'primary'; id: string }
  | { type: 'profile'; id: string; patch: Partial<Omit<Profile, 'id' | 'searches'>> }
  | { type: 'apply-account-defaults'; section: DefaultSection }
  | { type: 'apply-display' | 'apply-refresh'; profile?: string }
  | { type: 'save-word'; word: WordRule; list: WordList }
  | { type: 'remove-word'; id: string }
  | { type: 'apply-word'; id: string; enabled: boolean }
  | { type: 'apply-filters'; filter: TimelineFilter; profile?: string; inherit?: boolean }
  | { type: 'apply-images'; images: ImageOptions; profile?: string; inherit?: boolean }
  | { type: 'posted'; deck: string; primary: string; profile: string }
  | { type: 'saved-search'; profile: string; previous?: string; url?: string }
  | { type: 'create-deck'; id: string; title: string; primary?: string }
  | { type: 'rename-deck'; id: string; title: string }
  | { type: 'remove-deck'; id: string }
  | { type: 'move-deck'; id: string; to: number }
  | { type: 'add-column'; column: Column; remember?: boolean; below?: string; after?: string }
  | { type: 'edit-column'; id: string; patch: Partial<Omit<Column, 'id' | 'linkPriority'>> }
  | { type: 'link-priority'; id: string; level: LinkPriority }
  | { type: 'place-tile'; id: string; drop: Drop }
  | { type: 'reset-widths' }
  | { type: 'equalize'; lower?: string }
  | { type: 'resize-tiles'; sizes: { id: string; height: TileHeight }[] }
  | { type: 'move-column'; id: string; to: number }
  | { type: 'remove-column'; id: string }

function editSearch(state: State, profile: string, url?: string, previous?: string): State {
  const list = searchesFor(state, profile)
  if (previous && !list.includes(previous)) return state
  const rest = previous ? list.filter((u) => u !== previous) : list
  const normalized = url && xUrl(url)
  if (url && !normalized) return state
  const searches = normalized ? savedSearch(normalized, rest) : rest
  if (url && searches === rest) return state
  if (!state.profiles.length && profile === demo.id) return { ...state, searches }
  return { ...state, profiles: state.profiles.map((p) => (p.id === profile ? { ...p, searches } : p)) }
}

function removeDeck(state: State, id: string): State {
  const decks = state.decks.filter((d) => d.id !== id)
  if (!decks.length) throw Error('Cannot remove the last deck')
  return { ...state, decks, active: state.active === id ? decks[0].id : state.active }
}

function removeColumn(state: State, deck: Deck, id: string): State {
  if (!deck.columns.some((c) => c.id === id)) return state
  const columns = removeTiles(deck.columns, (c) => c.id === id)
  if (!columns.length && state.decks.length > 1) return removeDeck(state, deck.id)
  return { ...state, decks: state.decks.map((d) => (d.id === deck.id ? { ...d, columns } : d)) }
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
  // The destination deck keeps its own link tile.
  const keepsDeckLinks = tile.linkPriority === 'deck' && target?.columns.some((c) => c.linkPriority === 'deck')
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
      { id: destination.id, title: destination.title, primary: origin.primary, columns: [detached] },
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
    case 'preferences':
      return { ...state, prefs: { ...state.prefs, ...change.patch } }
    case 'window':
      return { ...state, prefs: { ...state.prefs, ...change.patch } }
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
    case 'profile':
      return {
        ...state,
        profiles: state.profiles.map((p) => (p.id === change.id ? { ...p, ...change.patch } : p)),
      }
    case 'apply-display':
    case 'apply-refresh': {
      const profile = state.profiles.find((p) => p.id === change.profile)
      if (change.profile !== undefined && !profile) return state
      const { width, sidebar, composer, header, refreshSeconds } = tileDefaults(state.prefs.defaults, profile)
      const display = change.type === 'apply-display'
      const matches = (tile: Column) => !profile || tile.profile === profile.id
      return {
        ...state,
        profiles: profile
          ? state.profiles
          : state.profiles.map((p) => {
              const { [display ? 'display' : 'refreshSeconds']: _, ...rest } = p
              return rest
            }),
        decks: state.decks.map((d) => ({
          ...d,
          columns: stacks(d.columns).flatMap((group) => {
            const resize = group.every(matches)
            return group.map((c) => {
              if (!matches(c)) return c
              if (!display) return c.kind === 'notifications' ? c : { ...c, refreshSeconds }
              if (c.kind === 'web') return { ...c, width }
              return { ...c, width: resize ? width : c.width, sidebar, composer, header }
            })
          }),
        })),
      }
    }
    case 'save-word': {
      const words = state.prefs[change.list] ?? []
      const next = words.some((w) => w.id === change.word.id)
        ? words.map((w) => (w.id === change.word.id ? change.word : w))
        : [...words, change.word]
      return { ...state, prefs: { ...state.prefs, [change.list]: next } }
    }
    case 'remove-word':
    case 'apply-word': {
      const { id } = change
      const list = state.prefs.allowedWords?.some((w) => w.id === id) ? 'allowedWords' : 'blockedWords'
      const words = state.prefs[list]
      if (!words?.some((w) => w.id === id)) return state
      const enable = change.type === 'apply-word' && change.enabled
      return {
        ...state,
        prefs:
          change.type === 'remove-word'
            ? { ...state.prefs, [list]: words.filter((w) => w.id !== id) }
            : state.prefs,
        decks: state.decks.map((d) => ({
          ...d,
          columns: d.columns.map((c) => {
            if (c.kind === 'web') return c
            const ids = c.wordIds ?? []
            if (ids.includes(id) === enable) return c
            return { ...c, wordIds: enable ? [...ids, id] : ids.filter((key) => key !== id) }
          }),
        })),
      }
    }
    // Store the value at the chosen level and make every column below it inherit again.
    case 'apply-filters':
    case 'apply-images': {
      const field = change.type === 'apply-images' ? 'images' : 'filter'
      const value = change.type === 'apply-images' ? change.images : change.filter
      const inherit = <T extends Profile | Column>(item: T): T => {
        const { [field]: _, ...rest } = item
        return rest as T
      }
      return {
        ...state,
        prefs: change.profile
          ? state.prefs
          : { ...state.prefs, defaults: { ...state.prefs.defaults, [field]: value } },
        profiles: state.profiles.map((p) =>
          !change.profile
            ? inherit(p)
            : p.id !== change.profile
              ? p
              : change.inherit
                ? inherit(p)
                : { ...p, [field]: value },
        ),
        decks: state.decks.map((d) => ({
          ...d,
          columns: d.columns.map((c) =>
            c.kind !== 'web' && (!change.profile || c.profile === change.profile) ? inherit(c) : c,
          ),
        })),
      }
    }
    case 'apply-account-defaults':
      return { ...state, profiles: state.profiles.map(({ [change.section]: _, ...p }) => p) }
    case 'saved-search':
      return editSearch(state, change.profile, change.url, change.previous)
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
      const tile = { ...column, stack: undefined, height: undefined }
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
      return edit({ columns: editTile(columns, change.id, patch) })
    }
    case 'link-priority':
      return setLinkPriority(state, target, change.id, change.level)
    case 'place-tile':
      return edit({ columns: placeTile(columns, change.id, change.drop) })
    case 'reset-widths':
      return edit({ columns: columns.map((column) => ({ ...column, width: 0 })) })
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
      return removeColumn(state, deck, change.id)
    default:
      throw Error('Unknown change')
  }
}

// The tile that takes a deck's links when no other destination is chosen:
// the one tile for all decks, otherwise the deck's own link tile.
export function linkTarget(state: State, deck: string) {
  for (const d of state.decks) {
    const tile = d.columns.find((c) => c.kind === 'web' && c.linkPriority === 'all')
    if (tile) return { deck: d.id, tile }
  }
  const tile = state.decks
    .find((d) => d.id === deck)
    ?.columns.find((c) => c.kind === 'web' && c.linkPriority === 'deck')
  return tile && { deck, tile }
}

// A deck's link tile acts like a normal one while a tile takes every deck's links.
export function effectiveLinkPriority(state: State, column: Column): LinkPriority {
  const level = column.kind === 'web' ? (column.linkPriority ?? 'normal') : 'normal'
  if (level !== 'deck') return level
  return state.decks.some((d) => d.columns.some((c) => c.kind === 'web' && c.linkPriority === 'all'))
    ? 'normal'
    : level
}

export const nextLinkPriority = (level: LinkPriority = 'normal'): LinkPriority =>
  level === 'normal' ? 'deck' : level === 'deck' ? 'all' : 'normal'

// The last tile switched to a level keeps it. Another deck link tile in the
// same deck becomes normal; another all-decks tile becomes its deck's link
// tile unless that deck already has one.
function setLinkPriority(state: State, deck: string, id: string, level: LinkPriority): State {
  if (!state.decks.some((d) => d.id === deck && d.columns.some((c) => c.id === id && c.kind === 'web')))
    return state
  const set = (c: Column, next: LinkPriority): Column => {
    const { linkPriority: _, ...rest } = c
    return next === 'normal' ? rest : { ...rest, linkPriority: next }
  }
  return {
    ...state,
    decks: state.decks.map((d) => ({
      ...d,
      columns: d.columns.map((c, _, columns) => {
        if (c.id === id) return set(c, level)
        if (level === 'deck' && d.id === deck && c.linkPriority === 'deck') return set(c, 'normal')
        if (level !== 'all' || c.linkPriority !== 'all') return c
        const deckTile = columns.some((t) => t.id !== c.id && t.id !== id && t.linkPriority === 'deck')
        return set(c, deckTile ? 'normal' : 'deck')
      }),
    })),
  }
}

export type LinkDestination =
  | { type: 'preferred' | 'web'; shift?: boolean; tile?: string }
  | { type: 'external' }
  | { type: 'adjacent'; tile?: string }
  | { type: 'deck'; id: string }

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
  const unchosen = (destination.type === 'web' || (destination.type === 'preferred' && web)) && !destination.shift
  const target = unchosen && linkTarget(state, source)
  if (target) {
    const change: Change = { type: 'edit-column', id: target.tile.id, patch: { url } }
    return { url, deck: target.deck, tile: target.tile.id, change }
  }
  if (destination.type === 'preferred' && state.prefs.preferredBrowser !== 'web') {
    const { tile, shift } = destination
    const fromWeb = shift && origin.columns.some((c) => c.id === tile && c.kind === 'web')
    return { url, profile: fromWeb ? origin.primary : profile }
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
  const tile: Column = {
    ...makeWebTile(state.prefs.defaults.width, url),
    ...(unchosen && web && { linkPriority: 'deck' }),
  }
  const change: Change = {
    type: 'add-column',
    column: tile,
    after: destination.type === 'adjacent' ? destination.tile : undefined,
  }
  return { url, deck: deck.id, tile: tile.id, change }
}
