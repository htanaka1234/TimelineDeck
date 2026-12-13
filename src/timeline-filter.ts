import { filterNames, matchesFilter, postLanguage } from './filters'
import { isHandle, xUrl, type Display } from './model'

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

// Only the social context above a post identifies a repost. The action
// button reflects the viewer's own activity, including on original posts.
function isRepost(post: Element, row: Element) {
  const repost =
    /(?:が|^)(?:リポスト|リツイート)(?:しました)?$|(?:^|\s)(?:reposted|retweeted)$|^(?:reposted|retweeted) by\s/i
  for (const el of row.querySelectorAll('[data-testid=socialContext]')) {
    const owner = el.closest(tweet)
    if (
      (owner && owner !== post) ||
      el.closest('[data-testid=quoteTweet], [data-testid=tweetText], [data-testid=User-Name]')
    )
      continue
    if (
      [el.textContent, el.getAttribute('aria-label')].some((value) =>
        repost.test(value?.replace(/[\u200e\u200f]/g, '').trim() ?? ''),
      )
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

// X splits a post across spans and can render emoji as images. Use the
// same plain text for copying and filtering, including already hidden rows.
export function tweetText(text: Element) {
  if (!text.querySelector('img, br')) return text.textContent ?? ''
  const body = text.cloneNode(true) as Element
  for (const img of body.querySelectorAll('img')) img.replaceWith(img.alt)
  for (const br of body.querySelectorAll('br')) br.replaceWith('\n')
  return body.textContent ?? ''
}

// X recycles rows and swaps the virtualized contents of existing cells.
// Clear only our own stale attributes, never remove any part of the X DOM.
export function filterTimeline(
  display: Display | undefined,
  hideAds: boolean,
  en: boolean,
  blocked?: (text: string) => boolean,
  allowed?: (text: string) => boolean,
) {
  const filter = display?.filter
  const hideReposts = display?.showReposts === false
  const rows = new Map<Element, string>()
  const labels = new Map<Element, string>()
  const handles = new Set<string>()
  if (
    blocked ||
    hideAds ||
    hideReposts ||
    filter?.showRegion ||
    filter?.languages.length ||
    filter?.regions.length
  ) {
    for (const post of document.querySelectorAll(tweet)) {
      if (post.parentElement?.closest(tweet)) continue
      const cell = post.closest('[data-testid=cellInnerDiv]')
      const row = cell && cell.querySelectorAll(tweet).length === 1 ? cell : post
      // Match the post and its quote separately, before scheduling About lookups.
      const bodies =
        blocked || allowed ? Array.from(post.querySelectorAll('[data-testid=tweetText]'), tweetText) : []
      if (blocked && bodies.some(blocked)) {
        rows.set(row, 'hide')
        continue
      }
      const include = !!allowed && bodies.some(allowed)
      if (!include && ((hideAds && isAd(post)) || (hideReposts && isRepost(post, row)))) {
        rows.set(row, 'hide')
        continue
      }
      if (!filter) continue
      const text = own(post, '[data-testid=tweetText]')
      const language = postLanguage(
        text?.getAttribute('lang') || text?.querySelector('[lang]')?.getAttribute('lang'),
      )
      if (!include && filter.languages.length && !filter.languages.includes(language)) {
        rows.set(row, 'hide')
        continue
      }
      // Showing a region badge may require a lookup. Never delay an allowed post for it.
      if (!filter.showRegion && (include || !filter.regions.length)) continue
      const { handle, label } = author(post)
      if (handle) handles.add(handle)
      const code = handle ? regions.get(handle) : 'unknown'
      if (!include && !code && filter.regions.length) rows.set(row, 'pending')
      else if (!include && code && !matchesFilter(filter, language, code)) rows.set(row, 'hide')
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
