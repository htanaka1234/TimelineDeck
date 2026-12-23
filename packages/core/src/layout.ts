import { timelineSources } from './shared-timeline.ts'
import type { SaveMedia } from './media.ts'
import {
  kindOf,
  webUrl,
  type Layout,
  type Mount,
  type PostMenuTarget,
  type Preferences,
  type State,
} from './model.ts'
import type { Panel } from './panels.ts'
import type { Head } from './timeline-heads.ts'
import type { GuestSignalType } from './guest-signals.ts'

export type ViewLayout = Layout & { prefs: Preferences; watched: Set<string>; busy: boolean }
export type GuestConfig = Omit<Mount, 'box' | 'tileNumber'> & {
  prefs: Preferences
  busy: boolean
  paused: boolean
  initial: boolean
  staging: boolean
  watchNotifications: boolean
  lookupRegions: boolean
  visible: boolean
  en: boolean
}

export type ProfileAction = 'follow' | 'unfollow'
export type ProfilePreview = {
  text: string
  counts?: string
  label?: string
  image?: string
  action?: ProfileAction | 'pending'
  partial?: boolean
}

export interface GuestMessages {
  'tile-number': [number?: number]
  heads: [items: Head[]]
  'profile-preview': [name: string, preview?: ProfilePreview]
  'author-regions': [results: Record<string, string>]
  config: [config: GuestConfig]
  command: [key: string]
}
export interface GuestHost {
  on<K extends keyof GuestMessages>(event: K, receive: (...args: GuestMessages[K]) => void): void
  send(type: GuestSignalType, value: string | PostMenuTarget): void
  saveMedia?: SaveMedia
}

export function watchesUnread({ mode, url }: Mount) {
  return mode === 'column' && kindOf(url) === 'notifications'
}

export function isXPage(url: string) {
  const u = webUrl(url)
  return (
    !!u &&
    u.protocol === 'https:' &&
    !u.port &&
    ['x.com', 'twitter.com', 'www.x.com', 'mobile.x.com', 'www.twitter.com', 'mobile.twitter.com'].includes(
      u.hostname,
    )
  )
}

export function resolveLayout(
  state: State,
  layout: Layout,
  panel: Panel | undefined,
  open: Pick<ReadonlySet<string>, 'has'>,
  searchOpen: boolean,
): ViewLayout | undefined {
  const { profiles, decks, prefs } = state
  const deck = decks.find((d) => d.id === layout.deck)
  if (!deck) return
  // Ignore a layout queued before an account, column or deck was removed.
  const shared = layout.mounts.some((m) => m.sharedTimeline)
    ? timelineSources({ ...state, active: deck.id }, deck.columns, new Set())
    : undefined
  const seen = new Set<string>()
  const mounts = layout.mounts.filter((m) => {
    if (m.sharedTimeline) {
      const tile = deck.columns.find((c) => c.id === m.key)
      if (
        panel ||
        m.mode !== 'column' ||
        !tile ||
        tile.profile !== m.profile ||
        tile.url !== m.url ||
        tile.homeTab !== m.display.homeTab ||
        shared?.get(m.key)?.id !== m.sharedTimeline ||
        seen.has(m.sharedTimeline)
      )
        return false
      seen.add(m.sharedTimeline)
    }
    if (m.mode === 'login') return panel?.mode === 'login' && m.profile === panel.profile.id
    if (m.mode === 'web') return !panel && deck.columns.some((c) => c.id === m.key && c.kind === 'web')
    if (!profiles.some((p) => p.id === m.profile)) return false
    if (panel) return m.mode === panel.mode && m.key === panel.mode
    return m.mode === 'column'
      ? deck.columns.some((c) => c.id === m.key && c.kind !== 'web' && c.profile === m.profile)
      : m.key === 'quick' && m.mode === 'search'
  })
  const watched = new Set<string>()
  for (const current of decks) {
    if (!open.has(current.id)) continue
    for (const column of current.columns) if (column.kind === 'notifications') watched.add(column.profile)
  }

  return {
    ...layout,
    mounts: mounts.map((m) => {
      if (m.mode !== 'web') return m
      const { url, profile, blockNewWindows } = deck.columns.find((c) => c.id === m.key)!
      return { ...m, url, profile, blockNewWindows }
    }),
    prefs,
    watched,
    busy: !panel && searchOpen,
  }
}

export function guestConfig(
  spec: Omit<Mount, 'box' | 'tileNumber'>,
  { prefs, en, watched }: ViewLayout,
  flags: Pick<GuestConfig, 'visible' | 'initial' | 'staging' | 'paused' | 'busy' | 'lookupRegions'>,
): GuestConfig {
  const selected =
    spec.mode === 'column' && spec.display.wordIds?.length ? new Set(spec.display.wordIds) : undefined
  return {
    ...spec,
    ...flags,
    prefs: {
      ...prefs,
      blockedWords: selected && prefs.blockedWords?.filter((w) => selected.has(w.id)),
      allowedWords: selected && prefs.allowedWords?.filter((w) => selected.has(w.id)),
    },
    en,
    paused: flags.paused || (spec.mode === 'column' && !flags.staging && !flags.visible),
    watchNotifications: spec.mode === 'column' && watched.has(spec.profile),
  }
}
