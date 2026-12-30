import { postUrl, webUrl, type PostMenuTarget } from '@timelinedeck/core/model'
import { selectedPostText } from '@timelinedeck/dom/selection'
import { tweetText } from './timeline-filter'

function postDetails(post: Element): PostMenuTarget {
  // A quoted post can have its own timestamp and be the only text in the card.
  const own = (el: Element) => el.closest('article, [data-testid=quoteTweet], div[role=link]') === post
  const text = Array.from(post.querySelectorAll('[data-testid=tweetText]')).find(own)
  const links = Array.from(post.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')).filter(
    (a) => own(a) && !a.closest('[data-testid=tweetText]') && postUrl(a.href),
  )
  const permalink = links.find((a) => a.querySelector('time')) || links[0]
  return { body: text && tweetText(text).trim(), post: permalink && postUrl(permalink.href) }
}
export function menuTarget(target: Element): PostMenuTarget | undefined {
  if (target.closest('input, textarea, [contenteditable=true], [role=textbox]')) return
  const selector = 'article[data-testid=tweet]'
  let post = target.closest(selector)
  if (!post && target.closest('[data-testid=cellInnerDiv]')) {
    const posts = target.querySelectorAll(selector)
    if (posts.length === 1) post = posts[0]
  }
  const result: PostMenuTarget = post ? postDetails(post) : {}
  const selected = window.getSelection()?.containsNode(target, true) ? selectedPostText(post ?? target) : ''
  const anchor = target.closest<HTMLAnchorElement>('a[href]')
  const photo = target.closest('[data-testid=tweetPhoto], [role=img]')
  const image = target instanceof HTMLImageElement ? target : photo?.querySelector('img')
  // X overlays the actual photo with a positioned element. Inline emoji are text.
  const emoji =
    image?.closest('[data-testid=tweetText]') && image.alt && !image.closest('[data-testid=tweetPhoto]')
  if (selected) result.text = selected
  else if (
    target.closest('video, [data-testid=videoPlayer], [data-testid=videoComponent], .deck-enlarge, .deck-prior')
  ) {
    if (!post) return
  } else if (anchor || (image && !emoji)) {
    if (image && !emoji) result.image = webUrl(image.currentSrc || image.src)?.href
    if (anchor && !(result.post && anchor.querySelector('time') && postUrl(anchor.href) === result.post))
      result.link = webUrl(anchor.href)?.href
  } else if (!target.closest('button,[role=button],[role=menuitem]')) {
    result.text = result.body
  }
  if (result.text || result.body || result.post || result.link || result.image) return result
}
