import { filterNames, matchesFilter, postLanguage, type TimelineFilter } from './filters'
import { isHandle, xUrl } from './model'

const tweet = 'article[data-testid=tweet]'
const quote = 'article, [data-testid=quoteTweet], div[role=link]'
function own<T extends Element>(post: Element, selector: string) {
  return Array.from(post.querySelectorAll<T>(selector)).find((el) => el.closest(quote) === post)
}

// Never classify a post by the author name, body, quoted content or link card.
function isAd(post: Element) {
  if (
    post.closest('[data-testid=placementTracking], [data-testid=promotedTweet]') ||
    own(post, '[data-testid=promotedIndicator], [data-testid=adIndicator]')
  )
    return true
  const content =
    '[data-testid=tweetText], [data-testid=User-Name], [data-testid="card.wrapper"], a, article [lang]'
  const label = /^(?:広告|プロモーション|Ad|Promoted|Sponsored)$/i
  for (const el of post.querySelectorAll('span, [aria-label]')) {
    if (
      (label.test(el.getAttribute('aria-label')?.trim() ?? '') ||
        (!el.childElementCount && label.test(el.textContent?.trim() ?? ''))) &&
      !el.closest(content) &&
      el.closest(quote) === post
    )
      return true
  }
  return false
}

function author(post: Element) {
  const time = own(post, 'a[href*="/status/"] time')
  const name = own(post, '[data-testid=User-Name]')
  const link = name?.querySelector<HTMLAnchorElement>('a[href]') ?? time?.closest('a')
  const url = link && xUrl(link.href)
  const handle = url && new URL(url).pathname.match(/^\/(\w{1,15})(?:\/status\/\d+.*)?\/?$/)?.[1]?.toLowerCase()
  return { handle: handle && isHandle(handle) ? handle : '', label: time ?? name }
}

const regions = new Map<string, string>()
export function receiveRegions(results: Record<string, string>) {
  for (const [handle, code] of Object.entries(results)) {
    if (regions.size >= 512) regions.delete(regions.keys().next().value!)
    regions.set(handle, code)
  }
}

// X recycles rows and swaps the virtualized contents of existing cells.
// Clear only our own stale attributes, never remove any part of the X DOM.
export function filterTimeline(filter: TimelineFilter | undefined, hideAds: boolean, en: boolean) {
  const rows = new Map<Element, string>()
  const labels = new Map<Element, string>()
  const handles = new Set<string>()
  if (hideAds || filter?.showRegion || filter?.languages.length || filter?.regions.length) {
    for (const post of document.querySelectorAll(tweet)) {
      if (post.parentElement?.closest(tweet)) continue
      const cell = post.closest('[data-testid=cellInnerDiv]')
      const row = cell && cell.querySelectorAll(tweet).length === 1 ? cell : post
      if (hideAds && isAd(post)) {
        rows.set(row, 'hide')
        continue
      }
      if (!filter) continue
      const text = own(post, '[data-testid=tweetText]')
      const language = postLanguage(
        text?.getAttribute('lang') || text?.querySelector('[lang]')?.getAttribute('lang'),
      )
      if (filter.languages.length && !filter.languages.includes(language)) {
        rows.set(row, 'hide')
        continue
      }
      if (!filter.showRegion && !filter.regions.length) continue
      const { handle, label } = author(post)
      if (handle) handles.add(handle)
      const code = handle ? regions.get(handle) : 'unknown'
      if (!code && filter.regions.length) rows.set(row, 'pending')
      else if (code && !matchesFilter(filter, language, code)) rows.set(row, 'hide')
      else if (filter.showRegion && label)
        labels.set(label, code ? (filterNames('regions', en).get(code) ?? '') : '…')
    }
  }
  for (const [name, values] of [
    ['data-deck-filter', rows],
    ['data-deck-region', labels],
  ] as const) {
    for (const el of document.querySelectorAll('[' + name + ']')) if (!values.has(el)) el.removeAttribute(name)
    for (const [el, value] of values) if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }
  // Prioritize the first unresolved authors, then retain known results for refresh.
  return [...handles].sort((a, b) => Number(regions.has(a)) - Number(regions.has(b))).slice(0, 40)
}
