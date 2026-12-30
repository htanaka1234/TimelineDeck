import { validId, type Column, type Mount, type State } from '@timelinedeck/core/model'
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
function settings(c: Column) {
  const { filter, refreshSeconds } = overridesOf(c).active
  return {
    refreshSeconds: c.refreshSeconds,
    filter: c.filter,
    wordIds: c.wordIds,
    showReposts: c.showReposts,
    active: { filter, refreshSeconds },
  }
}
export function sharedSettings(state: State, previous?: State): State {
  if (!state.prefs.sharedSpa) return state
  const decks = state.decks.map((deck) => {
    const prior = previous?.prefs.sharedSpa ? previous.decks.find((d) => d.id === deck.id) : undefined
    if (prior === deck) return deck
    const old = new Map(prior?.columns.map((c) => [c.id, c]))
    const groups = new Map<string, Column[]>()
    for (const c of deck.columns) {
      const id = key(c)
      if (!id) continue
      const group = groups.get(id)
      if (group) group.push(c)
      else groups.set(id, [c])
    }
    const updates = new Map<string, Column>()
    for (const [id, group] of groups) {
      if (group.length < 2) continue
      // Prefer an edited member, then an existing member over a newly inserted tile.
      const existing = group.filter((c) => {
        const before = old.get(c.id)
        return before && key(before) === id
      })
      const source =
        existing.find(
          (c) => overridesOf(c).active.refreshSeconds !== overridesOf(old.get(c.id)!).active.refreshSeconds,
        ) ??
        existing.find((c) => JSON.stringify(settings(c)) !== JSON.stringify(settings(old.get(c.id)!))) ??
        existing[0] ??
        group[0]
      const shared = settings(source)
      for (const c of group) {
        if (c === source || JSON.stringify(shared) === JSON.stringify(settings(c))) continue
        const { active, ...fields } = shared
        const local = overridesOf(c)
        updates.set(c.id, { ...c, ...fields, overrides: { ...local, active: { ...local.active, ...active } } })
      }
    }
    return updates.size ? { ...deck, columns: deck.columns.map((c) => updates.get(c.id) ?? c) } : deck
  })
  return { ...state, decks }
}
