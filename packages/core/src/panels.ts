import type { Profile } from './model'
import type { Post } from './sample-posts'
import type { WordList } from './words'

export type SettingsPage = {
  page: number
  section?: 'refresh'
  edit?: Profile
  newDeckProfile?: string
  addWord?: WordList
}

export type Panel =
  | { mode: 'login'; profile: Profile; choose?: boolean; prompted?: boolean }
  | { mode: 'setup'; profile: Profile }
  | { mode: 'compose'; profile: string; deck: string; primary: string; reply?: Post }
  | { mode: 'search'; profile: string; url: string; query?: string; latest?: boolean; prior?: boolean }
  | { mode: 'edit'; column: string; current?: string; pixels?: number; share?: number }
  | ({ mode: 'settings' } & SettingsPage)
  | { mode: 'picture'; src: string }
  | { mode: 'detail'; post: string }
  | { mode: 'add'; profile: string }
  | { mode: 'help' | 'storage' }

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
