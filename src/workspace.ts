import type { WordList, WordRule } from './words.ts'
import {
  demo,
  move,
  register,
  removeProfile,
  savedSearch,
  searchesFor,
  xUrl,
  type Column,
  type Deck,
  type DeckOptions,
  type ImageOptions,
  type Preferences,
  type Profile,
  type State,
} from './model.ts'
import type { TimelineFilter } from './filters.ts'

// Files from single-window releases store these three defaults globally.
// An override (including false) belongs only to its deck.
export function deckOptions(deck: Deck, prefs: Preferences): Required<DeckOptions> {
  return {
    alwaysOnTop: deck.alwaysOnTop ?? prefs.alwaysOnTop,
    pinSidebar: deck.pinSidebar ?? !!prefs.pinSidebar,
    narrowSidebar: deck.narrowSidebar ?? !!prefs.narrowSidebar,
  }
}

// Match the rail and the smallest-window breakpoint in style.css. A pinned
// wide rail takes 17% of the window, clamped to 204–240 CSS pixels.
export function minimumWidth(deck: Deck, prefs: Preferences) {
  const { narrowSidebar, pinSidebar } = deckOptions(deck, prefs)
  const column = deck.columns[0]?.width || (prefs.widePostText ? 262 : 310)
  if (narrowSidebar) return column + 56
  if (!pinSidebar) return column + 12
  return Math.max(column + 204, Math.min(column + 240, Math.ceil((column * 100) / 83)))
}

export type Change =
  | { type: 'preferences'; patch: Omit<Partial<Preferences>, keyof DeckOptions> }
  | { type: 'window'; patch: DeckOptions }
  | { type: 'register'; profile: Profile }
  | { type: 'remove-profile' | 'default-profile' | 'primary'; id: string }
  | { type: 'profile'; id: string; patch: Partial<Omit<Profile, 'id' | 'searches'>> }
  | { type: 'apply-topics' }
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
  | { type: 'add-column'; column: Column; remember?: boolean; after?: string }
  | { type: 'edit-column'; id: string; patch: Partial<Omit<Column, 'id'>> }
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
    case 'profile':
      return {
        ...state,
        profiles: state.profiles.map((p) => (p.id === change.id ? { ...p, ...change.patch } : p)),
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
            const ids = c.wordIds ?? []
            if (ids.includes(id) === enable) return c
            return { ...c, wordIds: enable ? [...ids, id] : ids.filter((key) => key !== id) }
          }),
        })),
      }
    }
    case 'apply-filters':
    case 'apply-images': {
      const patch = change.type === 'apply-images' ? { images: change.images } : { filter: change.filter }
      const accountPatch = !change.inherit
        ? patch
        : change.type === 'apply-images'
          ? { images: undefined }
          : { filter: undefined }
      return {
        ...state,
        prefs: change.profile ? state.prefs : { ...state.prefs, defaults: { ...state.prefs.defaults, ...patch } },
        profiles: change.profile
          ? state.profiles.map((p) => (p.id === change.profile ? { ...p, ...accountPatch } : p))
          : state.profiles,
        decks: state.decks.map((d) => ({
          ...d,
          columns: d.columns.map((c) =>
            !change.profile || c.profile === change.profile ? { ...c, ...patch } : c,
          ),
        })),
      }
    }
    case 'apply-topics':
      return {
        ...state,
        profiles: state.profiles.map((p) => ({ ...p, snoozedTopics: [...state.prefs.defaultSnoozedTopics] })),
      }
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
            ...deckOptions(deck, state.prefs),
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
    case 'remove-deck': {
      const decks = state.decks.filter((d) => d.id !== change.id)
      if (!decks.length) throw Error('Cannot remove the last deck')
      return { ...state, decks, active: state.active === change.id ? decks[0].id : state.active }
    }
    case 'add-column': {
      const index = change.after ? columns.findIndex((c) => c.id === change.after) + 1 : columns.length
      if (change.after && !index) throw Error('Missing original column')
      const next = edit({ columns: columns.toSpliced(index, 0, change.column) })
      return change.remember ? editSearch(next, change.column.profile, change.column.url) : next
    }
    case 'edit-column':
      return edit({ columns: columns.map((c) => (c.id === change.id ? { ...c, ...change.patch } : c)) })
    case 'move-column':
      return edit({
        columns: move(
          columns,
          columns.findIndex((c) => c.id === change.id),
          change.to,
        ),
      })
    case 'remove-column':
      return edit({ columns: columns.filter((c) => c.id !== change.id) })
    default:
      throw Error('Unknown change')
  }
}
