import {
  filterNames,
  filtersBy,
  matchesFilter,
  postLanguage,
  postRules,
  showsRegions,
} from '@timelinedeck/core/filters'
import { isHandle, postUrl, xUrl, type Display } from '@timelinedeck/core/model'
import type { TimelinePost } from '@timelinedeck/core/shared-timeline'
import type { WordMatcher } from '@timelinedeck/core/words'

const tweet = 'article[data-testid=tweet]'
const quote = 'article, [data-testid=quoteTweet], [data-testid=quoteTweetContainer], div[role=link]'
function own<T extends Element>(post: Element, selector: string) {
  return Array.from(post.querySelectorAll<T>(selector)).find((el) => el.closest(quote) === post)
}

function isQuotePost(post: Element) {
  return !!post.querySelector(
    '[data-testid=quoteTweet], [data-testid=quoteTweetContainer], article[data-testid=tweet], div[role=link]:has([data-testid=User-Name])',
  )
}

// The reply action exists on ordinary posts too. Only consider X's reply
// context outside the author's text, name, links and quoted content.
function isReply(post: Element) {
  if (own(post, '[data-testid=replyingTo], [data-testid=replyContext], [data-testid=replyingToUser]')) return true
  for (const el of post.querySelectorAll('span, div[dir], [aria-label]')) {
    if (
      el.closest(quote) !== post ||
      el.closest(
        '[data-testid=tweetText], [data-testid=User-Name], [data-testid="card.wrapper"], a, button, [role=button]',
      )
    )
      continue
    const context = /^(?:返信先(?:\s|[:：]|$)|Replying to(?:\s|$))/i
    const text = el.firstChild?.nodeType === Node.TEXT_NODE ? el.firstChild.textContent : ''
    if (context.test(el.getAttribute('aria-label')?.trim() ?? '') || context.test(text?.trim() ?? '')) return true
  }
  return false
}

// In a conversation X can omit "Replying to". Start at the requested
// status, not its ancestors, and stop at the next recommendation heading.
function threadReplies() {
  const id = location.pathname.match(/\/status\/(\d+)\/?$/)?.[1]
  if (!id) return
  const replies = new Set<Element>()
  let thread: Element | null = null
  for (const el of document.querySelectorAll(`main ${tweet}, main [role=heading]`)) {
    if (el.parentElement?.closest(tweet)) continue
    if (el.matches('[role=heading]')) {
      if (thread) break
    } else if (thread) {
      if (thread.contains(el)) replies.add(el)
    } else {
      const link = own(el, 'a[href*="/status/"] time')?.closest('a')
      if (link?.pathname.split('/status/')[1]?.split('/')[0] === id)
        thread = el.closest('section[role=region], [data-testid=primaryColumn], main')
    }
  }
  return replies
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
  const walker = text.ownerDocument.createTreeWalker(text, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  let body = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) body += node.textContent
    else if (node instanceof HTMLImageElement) body += node.alt
    else if (node instanceof HTMLBRElement) body += '\n'
  }
  return body
}

// Everything written on a post except its action buttons and counts, the time
// and media, which would match ordinary words or change on every refresh.
const unsearched =
  'button, [role=button], [role=group], time, script, style, [data-testid=tweetPhoto], [data-testid=videoComponent], [class^=deck-]'
function postText(row: Element) {
  let text = ''
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent
    if (!(node instanceof Element) || node.matches(unsearched)) return
    if (node instanceof HTMLImageElement) text += node.alt
    // Keep names, handles and paragraphs apart, but never split a sentence.
    else if (node.matches('[data-testid=tweetText], [data-testid=socialContext]'))
      text += '\n' + tweetText(node) + '\n'
    else {
      const block = !node.matches('a, b, i, em, strong, span')
      if (block) text += '\n'
      node.childNodes.forEach(visit)
      if (block) text += '\n'
    }
  }
  visit(row)
  return text
    .replace(/[\u200e\u200f\u2066-\u2069]/g, '')
    .replace(/\n+/g, '\n')
    .trim()
}

function postRow(post: Element) {
  const cell = post.closest('[data-testid=cellInnerDiv]')
  return cell && cell.querySelectorAll(tweet).length === 1 ? cell : post
}

function languageOf(text?: Element) {
  return postLanguage(text?.getAttribute('lang') || text?.querySelector('[lang]')?.getAttribute('lang'))
}

export function timelinePosts(): TimelinePost[] {
  const root = document.querySelector('[data-testid=primaryColumn]') ?? document.querySelector('main') ?? document
  const posts: TimelinePost[] = []
  const seen = new Set<string>()
  for (const post of root.querySelectorAll(tweet)) {
    if (post.parentElement?.closest(`${tweet}, [role=dialog], [data-testid=sidebarColumn]`)) continue
    const time = own(post, 'a[href*="/status/"] time')
    const url = postUrl(time?.closest('a')?.href ?? '')
    if (!url || seen.has(url)) continue
    seen.add(url)
    const text = own(post, '[data-testid=tweetText]')
    const quotedTexts = Array.from(post.querySelectorAll('[data-testid=tweetText]'))
      .filter((body) => body !== text)
      .map(tweetText)
    const handle = author(post).handle
    const row = postRow(post)
    posts.push({
      url,
      author: handle ? '@' + handle : 'X',
      time: time?.getAttribute('datetime') || time?.textContent?.trim() || '',
      text: text ? tweetText(text) : '',
      ...(quotedTexts.length ? { quotedTexts } : {}),
      fullText: postText(row),
      language: languageOf(text),
      quote: isQuotePost(post),
      reply: isReply(post),
      repost: isRepost(post, row),
      ad: isAd(post),
    })
  }
  return posts
}

// X recycles rows and swaps the virtualized contents of existing cells.
// Clear only our own stale attributes, never remove any part of the X DOM.
export function filterTimeline(
  display: Display | undefined,
  hideAds: boolean,
  en: boolean,
  blocked?: WordMatcher,
  allowed?: WordMatcher,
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
    showsRegions(filter) ||
    filtersBy(filter, 'languages') ||
    filtersBy(filter, 'regions')
  ) {
    const replies = filter?.replies && threadReplies()
    for (const post of document.querySelectorAll(tweet)) {
      if (post.parentElement?.closest(tweet)) continue
      const row = postRow(post)
      // Match the post and its quote separately, before scheduling About lookups.
      const bodies =
        blocked || allowed ? Array.from(post.querySelectorAll('[data-testid=tweetText]'), tweetText) : []
      let text: string | undefined
      const whole = () => (text ??= postText(row))
      if (blocked?.(bodies, whole)) {
        rows.set(row, 'hide')
        continue
      }
      const include = !!allowed?.(bodies, whole)
      if (!include && ((hideAds && isAd(post)) || (hideReposts && isRepost(post, row)))) {
        rows.set(row, 'hide')
        continue
      }
      if (!filter) continue
      const { rules, showRegion } = postRules(
        filter,
        !!filter.quotes && isQuotePost(post),
        !!filter.replies && (replies?.has(post) || isReply(post)),
      )
      const restrictRegions = !include && rules.some((rule) => rule.regions.length)
      const language = languageOf(own(post, '[data-testid=tweetText]'))
      if (!include && rules.some((rule) => rule.languages.length && !rule.languages.includes(language))) {
        rows.set(row, 'hide')
        continue
      }
      // Showing a region badge may require a lookup. Never delay an allowed post for it.
      if (!showRegion && !restrictRegions) continue
      const { handle, label } = author(post)
      if (handle) handles.add(handle)
      const code = handle ? regions.get(handle) : 'unknown'
      if (restrictRegions && !code) rows.set(row, 'pending')
      else if (restrictRegions && code && rules.some((rule) => !matchesFilter(rule, language, code)))
        rows.set(row, 'hide')
      else if (showRegion && label) labels.set(label, code ? (filterNames('regions', en).get(code) ?? '') : '…')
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
