// Each quoted post owns its own author and attachments, even without a nested article.
export const postScope =
  'article,[data-testid=quoteTweet],[data-testid=quoteTweetContainer],div[role=link]:has([data-testid=User-Name])'

function threadStems(post: Element, avatar: DOMRect) {
  const center = avatar.left + avatar.width / 2
  const stems = new Map<HTMLElement, number>()
  let continues = false
  for (const line of post.querySelectorAll<HTMLElement>('div:empty')) {
    const box = line.getBoundingClientRect()
    if (!box.width || box.width > 4 || box.height < 4) continue
    const below = box.top >= avatar.bottom - 1
    if (!below && box.bottom > avatar.top + 1) continue
    const shift = parseFloat(line.style.getPropertyValue('--deck-stem-shift')) || 0
    const original = box.left + box.width / 2 - shift
    if (Math.abs(original - center) >= 3) continue
    stems.set(line, original - avatar.left)
    if (below) continues = true
  }
  return { stems, continues }
}

// The first row (author and timestamp) stays beside the avatar. Move
// complete sibling rows, including attachments and the action bar, so
// quoted posts and media keep their internal layouts.
export function layoutPostText(enabled: boolean, root: ParentNode = document) {
  const prefix = root === document ? 'main ' : ''
  const old = new Set(root.querySelectorAll<HTMLElement>('[data-deck-wide]'))
  const oldStems = new Set(root.querySelectorAll<HTMLElement>('[data-deck-stem]'))
  const shifts = new Map<HTMLElement, number>()
  const next = new Map<HTMLElement, { indent: number; gap: number }>()
  if (enabled) {
    for (const post of root.querySelectorAll(prefix + 'article[data-testid=tweet]')) {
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
      const offset = content.getBoundingClientRect().left - box.left
      if (!box.width || offset < box.width || offset > box.width * 2) continue
      const { stems, continues } = threadStems(post, box)
      for (const [line, x] of stems) {
        shifts.set(line, offset / 4 - x)
        oldStems.delete(line)
      }
      const indent = continues || avatar.nextElementSibling ? offset / 2 : offset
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
    for (const entry of root.querySelectorAll(prefix + '[data-testid=notification]')) {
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
  for (const line of oldStems) {
    line.removeAttribute('data-deck-stem')
    line.style.removeProperty('--deck-stem-shift')
  }
  for (const [line, shift] of shifts) {
    if (!line.hasAttribute('data-deck-stem')) line.setAttribute('data-deck-stem', '')
    if (line.style.getPropertyValue('--deck-stem-shift') !== shift + 'px')
      line.style.setProperty('--deck-stem-shift', shift + 'px')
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
