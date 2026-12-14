// Each quoted post owns its own author and attachments, even without a nested article.
export const postScope =
  'article,[data-testid=quoteTweet],[data-testid=quoteTweetContainer],div[role=link]:has([data-testid=User-Name])'

// The incoming stem ends above the avatar. Only a continuation below
// the avatar needs the left margin for the rest of this post.
function continuesThread(post: Element, avatarNode: Element, avatar: DOMRect) {
  if (avatarNode.nextElementSibling) return true
  const center = avatar.left + avatar.width / 2
  for (const line of post.querySelectorAll('div:empty')) {
    const box = line.getBoundingClientRect()
    if (
      box.width > 0 &&
      box.width <= 4 &&
      box.height >= 4 &&
      Math.abs(box.left + box.width / 2 - center) < 3 &&
      box.top >= avatar.bottom - 1
    )
      return true
  }
  return false
}

// The first row (author and timestamp) stays beside the avatar. Move
// complete sibling rows, including attachments and the action bar, so
// quoted posts and media keep their internal layouts.
export function layoutPostText(enabled: boolean) {
  const old = new Set(document.querySelectorAll<HTMLElement>('[data-deck-wide]'))
  const next = new Map<HTMLElement, { indent: number; gap: number }>()
  if (enabled) {
    for (const post of document.querySelectorAll('main article[data-testid=tweet]')) {
      if (post.closest('[role=dialog],[data-testid=quoteTweet]')) continue
      const avatar = post.querySelector('[data-testid=Tweet-User-Avatar]')
      const rail = avatar?.parentElement
      const content = rail?.nextElementSibling
      const header = content?.firstElementChild
      if (
        !avatar ||
        !rail ||
        !content ||
        !header ||
        !(header.matches('[data-testid=User-Name]') || header.querySelector('[data-testid=User-Name]'))
      )
        continue
      const box = avatar.getBoundingClientRect()
      const indent = content.getBoundingClientRect().left - box.left
      if (!box.width || indent < box.width || indent > box.width * 2 || continuesThread(post, avatar, box))
        continue
      let first = true
      for (let row = header.nextElementSibling; row; row = row.nextElementSibling) {
        if (!(row instanceof HTMLElement) || !row.getClientRects().length) continue
        const gap = first ? Math.max(0, box.bottom + 5 - row.getBoundingClientRect().top) : 0
        first = false
        next.set(row, { indent, gap })
        old.delete(row)
      }
    }
    // X renders likes, follows, etc. with the event icon on a separate
    // rail. Leave the row of profile pictures next to the event icon.
    for (const entry of document.querySelectorAll('main [data-testid=notification]')) {
      if (entry.closest('[role=dialog],[data-testid=quoteTweet]')) continue
      const rail = entry.firstElementChild?.firstElementChild
      const icon = rail?.querySelector('svg')
      const content = rail?.nextElementSibling
      const body = content?.firstElementChild
      if (!rail || !icon || !content || !body) continue
      const box = rail.getBoundingClientRect()
      const indent = content.getBoundingClientRect().left - box.left
      if (!box.width || indent < box.width || indent > box.width * 2) continue
      for (const line of body.children) {
        if (!(line instanceof HTMLElement)) continue
        if (
          line === body.firstElementChild &&
          line.querySelector(
            'img[src*="/profile_images/"], [data-testid^=UserAvatar], [data-testid=UserAvatar-Container]',
          ) &&
          !line.querySelector('time')
        )
          continue
        const gap = Math.max(0, icon.getBoundingClientRect().bottom + 5 - line.getBoundingClientRect().top)
        next.set(line, { indent, gap })
        old.delete(line)
      }
    }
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
