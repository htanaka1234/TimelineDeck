import { isHandle } from './model'

export const profileStyles = `
@media (max-width:360px) {
  [data-testid="HoverCard" i] {min-width:0!important;max-width:calc(100vw - 12px)!important;box-sizing:border-box!important;overflow-wrap:anywhere;translate:var(--deck-card-x,0) 0}
}
.deck-profile{position:fixed;left:50%;transform:translateX(-50%);width:min(300px,calc(100vw - 12px));z-index:9997;box-sizing:border-box;overflow:auto;overscroll-behavior:contain;padding:12px 14px;border-radius:14px;background:Canvas;color:CanvasText;border:1px solid #8998a84d;box-shadow:0 3px 14px #0003;text-decoration:none;overflow-wrap:anywhere;font:14px/1.45 system-ui,sans-serif}
.deck-profile img{float:left;border-radius:50%;margin:3px 10px 4px 0}
.deck-profile b,.deck-profile span{display:block}
.deck-profile span{font-size:13px;opacity:.75}
.deck-profile div:not(:empty){clear:both;padding-top:8px;white-space:pre-line}`

// X's compact layout can omit its hover card. Only start a lookup after
// the pointer has settled on a post author and X has had time to respond.
export function profileCard(enabled: () => boolean, lookup: (handle: string) => void) {
  let anchor: HTMLAnchorElement | undefined
  let card: HTMLAnchorElement | undefined
  let handle = ''
  let timer = 0
  let leave = 0

  function dismiss() {
    clearTimeout(timer)
    clearTimeout(leave)
    anchor = undefined
    if (card) {
      card.remove()
      card = undefined
      lookup('')
    }
  }
  function nativeCard() {
    if (innerWidth > 360) return false
    const el = document.querySelector<HTMLElement>('[data-testid="HoverCard" i]')
    if (!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return false
    const shift = parseFloat(el.style.getPropertyValue('--deck-card-x')) || 0
    const delta = Math.max(6 - rect.left, Math.min(0, innerWidth - 6 - rect.right))
    if (Math.abs(delta) > 0.1) el.style.setProperty('--deck-card-x', shift + delta + 'px')
    return true
  }
  function show(link: HTMLAnchorElement, name: string) {
    if (!enabled() || !link.isConnected || nativeCard() || !link.matches(':hover')) return dismiss()
    const post = link.closest('article')
    if (!post) return dismiss()
    const author = Array.from(post.querySelectorAll<HTMLAnchorElement>('[data-testid="User-Name"] a[href]')).find(
      (a) => a.pathname.toLowerCase() === link.pathname.toLowerCase(),
    )
    const label = author?.innerText.trim().split('\n')[0]
    handle = name
    const el = document.createElement('a')
    el.className = 'deck-profile'
    el.href = '/' + name
    const rect = link.getBoundingClientRect()
    const below = rect.bottom <= innerHeight / 2
    const inset = Math.ceil(below ? rect.bottom : innerHeight - rect.top) + 4
    el.style[below ? 'top' : 'bottom'] = inset + 'px'
    el.style.maxHeight = Math.max(50, innerHeight - inset - 36) + 'px'
    const background = getComputedStyle(document.body).backgroundColor
    if (background !== 'rgba(0, 0, 0, 0)') el.style.backgroundColor = background
    el.style.color = getComputedStyle(post.querySelector('[data-testid=tweetText]') ?? author ?? post).color
    const image = Array.from(post.querySelectorAll<HTMLImageElement>('a[href] img[src*="/profile_images/"]')).find(
      (img) => img.closest('a')?.pathname.toLowerCase() === link.pathname.toLowerCase(),
    )
    if (image?.currentSrc.startsWith('https://pbs.twimg.com/')) {
      const avatar = new Image(32, 32)
      avatar.src = image.currentSrc
      avatar.alt = ''
      el.append(avatar)
    }
    if (label && !label.startsWith('@')) {
      const title = document.createElement('b')
      title.textContent = label
      el.append(title)
    }
    const user = document.createElement('span')
    user.textContent = '@' + name
    el.append(user, document.createElement('div'))
    document.body.append(el)
    card = el
    lookup(name)
  }
  window.addEventListener(
    'pointerover',
    (e) => {
      if (!e.isTrusted || e.pointerType !== 'mouse' || e.buttons || !(e.target instanceof Element)) return
      if (card?.contains(e.target) || anchor?.contains(e.target)) {
        clearTimeout(leave)
        return
      }
      if (innerWidth > 360) return
      const link = e.target.closest<HTMLAnchorElement>('a[href]')
      if (
        !link ||
        link.origin !== location.origin ||
        !link.closest('article') ||
        !e.target.closest('[data-testid=User-Name],[data-testid=Tweet-User-Avatar],[data-testid^=UserAvatar]') ||
        !enabled()
      )
        return
      const name = link.pathname.slice(1).replace(/\/$/, '')
      if (!isHandle(name)) return
      dismiss()
      anchor = link
      timer = window.setTimeout(() => show(link, name), 650)
    },
    true,
  )
  window.addEventListener(
    'pointerout',
    (e) => {
      if (!anchor || !(e.target instanceof Node) || !(anchor.contains(e.target) || card?.contains(e.target)))
        return
      if (e.relatedTarget instanceof Node && (anchor.contains(e.relatedTarget) || card?.contains(e.relatedTarget)))
        return
      if (!card) return dismiss()
      leave = window.setTimeout(dismiss, 160)
    },
    true,
  )
  for (const type of ['resize', 'blur', 'pagehide']) window.addEventListener(type, dismiss)
  window.addEventListener(
    'scroll',
    (e) => {
      if (e.target !== card) dismiss()
    },
    true,
  )
  return {
    close() {
      if (!card) return false
      dismiss()
      return true
    },
    update() {
      const native = nativeCard()
      if (anchor && (!enabled() || !anchor.isConnected || native)) dismiss()
    },
    fill(name: string, text: string) {
      if (card && handle.toLowerCase() === name && !nativeCard()) card.lastElementChild!.textContent = text
    },
  }
}
