import type { Profile } from './model'
import type { Post } from './sample-posts'
import type { WordList } from './words'

// The numbers are stable: hosts and tests open pages by number. The order on screen is separate.
export const settingsPages = {
  general: 0,
  appearance: 1,
  accounts: 2,
  decks: 3,
  extensions: 4,
  data: 5,
  about: 6,
  tiles: 7,
  shortcuts: 8,
  refresh: 9,
  filters: 10,
  links: 11,
} as const

export type SettingsPage = {
  // Without a page, an open Settings window keeps its current page.
  page?: number
  section?: 'refresh'
  edit?: Profile
  newDeckProfile?: string
  renameDeck?: string
  addWord?: WordList
  // The word to start with, and the tile whose settings or menu asked for it.
  word?: string
  tile?: string
}

export type Panel =
  | { mode: 'login'; profile: Profile; choose?: boolean; prompted?: boolean }
  | { mode: 'setup'; profile: Profile }
  | { mode: 'compose'; profile: string; deck: string; primary: string; reply?: Post }
  | { mode: 'search'; profile: string; url: string; query?: string; latest?: boolean; prior?: boolean }
  | { mode: 'edit'; column: string; current?: string; pixels?: number; share?: number; confirmRemove?: boolean }
  | ({ mode: 'settings' } & SettingsPage)
  | { mode: 'picture'; src: string }
  | { mode: 'detail'; post: string }
  | { mode: 'add'; profile: string; initialKind?: 'search' }
  | { mode: 'storage' }

export function keyOf(panel: Panel) {
  if (panel.mode === 'setup') return 'login'
  if (panel.mode === 'edit') return 'edit-' + panel.column
  return panel.mode
}

export function deckChild(panel: Panel) {
  return panel.mode === 'compose' || panel.mode === 'search'
}

export function scoped(panel: Panel) {
  return panel.mode === 'add' || panel.mode === 'edit' || deckChild(panel)
}
