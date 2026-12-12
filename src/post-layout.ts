// X draws the thread stem below the avatar for a parent, and in a
// separate strip above it for the last reply. Do not move either row.
function threaded(post: Element, rail: Element, avatar: DOMRect) {
  if (rail.childElementCount !== 1) return true
  const center = avatar.left + avatar.width / 2
  for (const line of post.querySelectorAll('div:empty')) {
    const box = line.getBoundingClientRect()
    if (
      box.width > 0 &&
      box.width <= 4 &&
      box.height >= 4 &&
      Math.abs(box.left + box.width / 2 - center) < 3 &&
      (box.bottom <= avatar.top + 1 || box.top >= avatar.bottom - 1)
    )
      return true
  }
  return false
}

// Style only the outer text row. Keep names, quoted posts, attachments
// and action targets in the site's own layout. Read before writing so
// a full screen of posts requires just one layout pass.
export function layoutPostText(enabled: boolean) {
  const old = new Set(document.querySelectorAll<HTMLElement>('[data-deck-wide]'))
  const next = new Map<HTMLElement, { indent: number; gap: number }>()
  if (enabled)
    for (const post of document.querySelectorAll('main article[data-testid=tweet]')) {
      if (post.closest('[role=dialog],[data-testid=quoteTweet]')) continue
      const avatar = post.querySelector('[data-testid=Tweet-User-Avatar]')
      const rail = avatar?.parentElement
      const content = rail?.nextElementSibling
      const body = content?.querySelector<HTMLElement>(':scope > div > [data-testid=tweetText]')?.parentElement
      if (!avatar || !rail || !content || !body || !content.querySelector('[data-testid=User-Name]')) continue
      const box = avatar.getBoundingClientRect()
      const indent = content.getBoundingClientRect().left - box.left
      if (!box.width || indent < box.width || indent > box.width * 2 || threaded(post, rail, box)) continue
      const gap = Math.max(0, box.bottom + 5 - body.getBoundingClientRect().top)
      next.set(body, { indent, gap })
      old.delete(body)
    }
  for (const el of old) {
    el.removeAttribute('data-deck-wide')
    el.style.removeProperty('--deck-indent')
    el.style.removeProperty('--deck-gap')
  }
  for (const [el, { indent, gap }] of next) {
    if (!el.hasAttribute('data-deck-wide')) el.setAttribute('data-deck-wide', '')
    if (el.style.getPropertyValue('--deck-indent') !== indent + 'px')
      el.style.setProperty('--deck-indent', indent + 'px')
    if (el.style.getPropertyValue('--deck-gap') !== gap + 'px') el.style.setProperty('--deck-gap', gap + 'px')
  }
}
