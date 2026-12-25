import { filtersBy, postRules, showsRegions } from './filters.ts'
import { columnDisplay, webUrl, type Column, type Display, type Preferences, type State } from './model.ts'
import { matchWords } from './words.ts'

export type TimelinePost = {
  url: string
  author: string
  text: string
  quotedTexts?: string[]
  fullText?: string
  language: string
  quote: boolean
  reply: boolean
  repost: boolean
  ad: boolean
  time: string
}

export type TimelineSource = { id: string; leader: string; tiles: string[] }

export function timelineSources(state: State, columns: Column[], originals: ReadonlySet<string>) {
  const sources = new Map<string, TimelineSource>()
  const byTile = new Map<string, TimelineSource>()
  if (!state.prefs.sharedTimeline || !state.profiles.length) return byTile
  for (const column of columns) {
    if (originals.has(column.id) || !['home', 'search', 'bookmarks'].includes(column.kind)) continue
    const { filter, url, profile, homeTab, refreshSeconds } = columnDisplay(state, column)
    if (filtersBy(filter, 'regions') || showsRegions(filter)) continue
    const page = webUrl(url)
    if (page?.origin !== 'https://x.com') continue
    if (column.kind === 'home' && page.pathname !== '/home') continue
    if (column.kind === 'bookmarks' && page.pathname !== '/i/bookmarks') continue
    if (
      column.kind === 'search' &&
      (page.pathname !== '/search' ||
        !page.searchParams.get('q')?.trim() ||
        !['', 'top', 'live'].includes(page.searchParams.get('f') ?? ''))
    )
      continue
    const id = JSON.stringify([
      state.active,
      profile,
      url,
      column.kind === 'home' ? (homeTab ?? 'forYou') : null,
      refreshSeconds,
    ])
    const source = sources.get(id) ?? { id, leader: column.id, tiles: [] }
    source.tiles.push(column.id)
    sources.set(id, source)
    byTile.set(column.id, source)
  }
  return byTile
}

export function filterPosts(posts: TimelinePost[], display: Display, prefs: Preferences) {
  const blocked = matchWords(prefs.blockedWords, display.wordIds)
  const allowed = matchWords(prefs.allowedWords, display.wordIds)
  return posts.filter((post) => {
    const bodies = [post.text, ...(post.quotedTexts ?? [])]
    const whole = () => post.fullText ?? bodies.join('\n')
    if (blocked?.(bodies, whole)) return false
    if (allowed?.(bodies, whole)) return true
    if ((prefs.hideAds && post.ad) || (display.showReposts === false && post.repost)) return false
    return (
      !display.filter ||
      postRules(display.filter, post.quote, post.reply).rules.every(
        (rule) => !rule.languages.length || rule.languages.includes(post.language),
      )
    )
  })
}
