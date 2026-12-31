import {
  tileDefaults,
  validId,
  type Column,
  type Mount,
  type State,
  type Unshared,
} from '@timelinedeck/core/model'
import { overridesOf } from '@timelinedeck/core/inheritance'

export function route(m: Pick<Mount, 'mode' | 'profile' | 'url'>) {
  if (m.mode !== 'column' || !validId(m.profile)) return
  const u = URL.parse(m.url)
  if (!u || u.origin !== 'https://x.com' || u.hash || u.username || u.password) return
  if (u.pathname === '/search') {
    const q = u.searchParams.get('q')
    if (
      !q?.trim() ||
      [...u.searchParams.keys()].some((k) => !['q', 'src', 'f'].includes(k)) ||
      !['live', null].includes(u.searchParams.get('f'))
    )
      return
    return '/search?q=' + encodeURIComponent(q) + '&src=typed_query' + (u.searchParams.has('f') ? '&f=live' : '')
  }
  if (u.search) return
  if (['/i/history', '/i/bookmarks', '/bookmarks'].includes(u.pathname)) return '/i/history'
  if (/^\/(home|notifications(\/mentions)?|i\/lists\/\d+)$/.test(u.pathname)) return u.pathname
}

function key(c: Column) {
  if (c.kind === 'web') return
  const path = route({ mode: 'column', profile: c.profile, url: c.url })
  if (path) return JSON.stringify([c.profile, path, path === '/home' && c.homeTab === 'following'])
}
function settings(c: Column): Unshared {
  const { filter, refreshSeconds } = overridesOf(c).active
  return {
    refreshSeconds: c.refreshSeconds,
    filter: c.filter,
    wordIds: c.wordIds,
    showReposts: c.showReposts,
    active: { filter, refreshSeconds },
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

// Saved settings omit undefined values. Name every field so that each one is replaced.
function assign(c: Column, { active, refreshSeconds, filter, wordIds, showReposts }: Unshared): Column {
  const local = overridesOf(c)
  const next = { ...local.active, filter: active.filter, refreshSeconds: active.refreshSeconds }
  return { ...c, refreshSeconds, filter, wordIds, showReposts, overrides: { ...local, active: next } }
}
// Carry an edit made while sharing over to the tile's own settings.
function keepEdit(own: Unshared, was: Unshared, now: Unshared): Unshared {
  const next = { ...own, active: { ...own.active } }
  // An inherited interval can change without an edit to this tile.
  if (was.active.refreshSeconds !== now.active.refreshSeconds) {
    next.refreshSeconds = now.refreshSeconds
    next.active.refreshSeconds = now.active.refreshSeconds
  }
  if (!same([was.filter, was.active.filter], [now.filter, now.active.filter])) {
    next.filter = now.filter
    next.active.filter = now.active.filter
  }
  if (was.showReposts !== now.showReposts) next.showReposts = now.showReposts
  const before = was.wordIds ?? [],
    after = now.wordIds ?? []
  if (!same(before, after)) {
    const kept = (own.wordIds ?? []).filter((id) => after.includes(id) || !before.includes(id))
    next.wordIds = [...new Set([...kept, ...after.filter((id) => !before.includes(id))])]
  }
  return next
}
function restore(state: State, { unshared, ...c }: Column): Column {
  if (!unshared) return c
  const { blockedWords = [], allowedWords = [], defaults } = state.prefs
  const words = new Set([...blockedWords, ...allowedWords].map((w) => w.id))
  const account = state.profiles.find((p) => p.id === c.profile)
  return assign(c, {
    ...unshared,
    refreshSeconds: unshared.active.refreshSeconds ?? tileDefaults(defaults, account).refreshSeconds,
    // Removing a word only updates the settings in use.
    wordIds: unshared.wordIds?.filter((id) => words.has(id)),
  })
}

// Tiles with the same timeline use one tile's settings. Each remembers its own
// in `unshared` until sharing is turned off or no such tile is left.
export function sharedSettings(state: State, previous?: State): State {
  const sharing = state.prefs.sharedSpa
  if (!sharing && !state.decks.some((d) => d.columns.some((c) => c.unshared))) return state
  const decks = state.decks.map((deck) => {
    const prior = previous?.prefs.sharedSpa ? previous.decks.find((d) => d.id === deck.id) : undefined
    if (sharing && prior === deck) return deck
    const old = new Map(prior?.columns.map((c) => [c.id, c]))
    const updates = new Map<string, Column>()
    for (const c of deck.columns) {
      const before = old.get(c.id)
      if (!c.unshared || !before) continue
      const unshared = keepEdit(c.unshared, settings(before), settings(c))
      if (!same(unshared, c.unshared)) updates.set(c.id, { ...c, unshared })
    }
    const columns = deck.columns.map((c) => updates.get(c.id) ?? c)
    const groups = new Map<string, Column[]>()
    for (const c of columns) {
      const id = sharing && key(c)
      if (!id) continue
      const group = groups.get(id)
      if (group) group.push(c)
      else groups.set(id, [c])
    }
    const grouped = new Set<Column>()
    for (const [id, group] of groups) {
      if (group.length < 2) continue
      for (const c of group) grouped.add(c)
      // Prefer an edited member, then an existing member over a newly inserted tile.
      const existing = group.filter((c) => {
        const before = old.get(c.id)
        return before && key(before) === id
      })
      const source =
        existing.find(
          (c) => overridesOf(c).active.refreshSeconds !== overridesOf(old.get(c.id)!).active.refreshSeconds,
        ) ??
        existing.find((c) => !same(settings(c), settings(old.get(c.id)!))) ??
        existing[0] ??
        group[0]
      const shared = settings(source)
      for (const c of group) {
        const own = settings(c)
        if (c === source || same(shared, own)) continue
        updates.set(c.id, { ...assign(c, shared), unshared: c.unshared ?? own })
      }
    }
    for (const c of columns) if (c.unshared && !grouped.has(c)) updates.set(c.id, restore(state, c))
    return updates.size ? { ...deck, columns: columns.map((c) => updates.get(c.id) ?? c) } : deck
  })
  return { ...state, decks }
}
