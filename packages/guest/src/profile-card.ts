import { isHandle } from '@timelinedeck/core/model'
import type { ProfileAction, ProfilePreview } from '@timelinedeck/core/layout'
import { postScope } from './post-layout'

export const profileStyles = `
@media (max-width:360px) {
  [data-testid="HoverCard" i], [data-testid="HoverCard" i] > div {min-width:0!important;max-width:calc(100vw - 12px)!important;box-sizing:border-box!important;overflow-wrap:anywhere}
  [data-testid="HoverCard" i] {translate:var(--deck-card-x,0) 0;max-height:calc(100vh - 12px)!important;overflow:auto;overscroll-behavior:contain}
  [data-testid="HoverCard" i] a:is([href$="/following"],[href$="/followers"],[href$="/verified_followers"]) {font-weight:700!important; & *{font-weight:inherit!important}}
}
.deck-profile{position:fixed;left:50%;transform:translateX(-50%);width:min(300px,calc(100vw - 12px));z-index:9997;box-sizing:border-box;overflow:auto;overscroll-behavior:contain;padding:12px 14px;border-radius:14px;background:Canvas;color:CanvasText;border:1px solid #8998a84d;box-shadow:0 3px 14px #0003;text-decoration:none;overflow-wrap:anywhere;font:14px/1.45 system-ui,sans-serif}
.deck-profile a{display:block;color:inherit;text-decoration:none}
.deck-profile a:hover b{text-decoration:underline}
.deck-profile img{display:block;border-radius:50%;margin:0 0 8px}
.deck-profile b,.deck-profile span{display:block}
.deck-profile span{font-size:13px;opacity:.75}
.deck-profile .deck-bio:not(:empty){clear:both;padding-top:8px;white-space:pre-line}
.deck-profile .deck-bio strong{font-weight:700}
.deck-profile .deck-actions{position:relative;z-index:1;float:right;display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;max-width:100%;margin:0 0 6px 6px}
.deck-profile .deck-actions:empty{display:none}
.deck-profile .deck-actions strong{width:100%;text-align:center;font-size:14px}
.deck-profile button{font:600 13px/18px system-ui,sans-serif;padding:6px 12px;border-radius:999px;border:1px solid #8998a880;background:transparent;color:inherit;cursor:pointer}
.deck-profile button[data-action=follow]{background:var(--deck-fg);color:var(--deck-bg,Canvas);border-color:transparent}
.deck-profile button[data-action=follow]:hover{opacity:.85}
.deck-profile button[data-action=confirm]{background:#d6113d;color:white;border-color:transparent}
.deck-profile button[data-action=unfollow]:is(:hover,:focus-visible){background:#f4212e18;color:#e02446;border-color:#f4212e66}
.deck-profile button:disabled{cursor:default;opacity:.7}
.deck-profile [role=progressbar]{width:18px;height:18px;margin:5px;border:3px solid #1d9bf044;border-top-color:#1d9bf0;border-radius:50%;animation:deck-spin .75s linear infinite}
@keyframes deck-spin{to{transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce){.deck-profile [role=progressbar]{animation:none}}`

const header = '[data-testid=User-Name]'
const avatar = '[data-testid=Tweet-User-Avatar],[data-testid^=UserAvatar],img[src*="/profile_images/"]'

function mentionName(link: Element) {
  if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin) return
  const text = link.textContent.trim()
  if (!text.startsWith('@')) return
  const name = text.slice(1)
  if (isHandle(name) && link.pathname.replace(/\/$/, '').toLowerCase() === '/' + name.toLowerCase()) return name
}

function authorPart(target: Element) {
  const part = target.closest(header + ',' + avatar)
  if (part?.closest('article') && !target.closest('[data-testid=tweetText]')) return part
}

function profileAt(target: Element) {
  const part = authorPart(target)
  if (!part) {
    const name = mentionName(target)
    if (name) return { post: target.closest(postScope) ?? target.parentElement ?? target, name }
    return
  }
  // X frequently makes the entire quote one link. Resolve its unlinked author
  // inside that quote only, never from a surrounding post or a body mention.
  const post = part.closest(postScope)
  if (!post) return
  const local = <T extends Element>(selector: string) =>
    Array.from(post.querySelectorAll<T>(selector)).find((el) => el.closest(postScope) === post)
  const author = part.matches(header) ? part : local(header)
  const link = target.closest<HTMLAnchorElement>('a[href]')
  const direct = link?.origin === location.origin && link.pathname.match(/^\/(\w{1,15})\/?$/)?.[1]
  let name = direct || ''
  if (!name && post.parentElement?.closest('article')) {
    const profile =
      author?.querySelector<HTMLAnchorElement>('a[href]') ??
      local('a[href*="/status/"] time')?.closest('a') ??
      link
    const byId = local('[data-testid^=UserAvatar-Container-]')
      ?.getAttribute('data-testid')
      ?.slice('UserAvatar-Container-'.length)
    const byLink =
      profile?.origin === location.origin && profile.pathname.match(/^\/(\w{1,15})(?:\/status\/\d+)?\/?$/)?.[1]
    const handles = new Set<string>()
    for (const span of author?.querySelectorAll('span') ?? []) {
      const match = span.textContent.trim().match(/^@(\w{1,15})$/)
      if (match) handles.add(match[1])
    }
    name = byId || byLink || (handles.size === 1 ? [...handles][0] : '')
  }
  if (!isHandle(name)) return
  const label = author?.textContent?.split(new RegExp('@' + name + '\\b', 'i'))[0].trim()
  const image = local<HTMLImageElement>('img[src*="/profile_images/"]')
  return { post, author, name, label, image }
}

// X's compact layout can omit its hover card. Only start a lookup after
// the pointer has settled on an author or mention and X has had time to respond.
export function profileCard(
  enabled: () => boolean,
  lookup: (handle: string, link?: Element) => void,
  act: (handle: string, action: ProfileAction) => void,
  en: () => boolean,
) {
  let anchor: Element | undefined
  let card:
    | {
        root: HTMLDivElement
        name: string
        actions: HTMLDivElement
        bio: HTMLDivElement
        profile: HTMLAnchorElement
      }
    | undefined
  let timer = 0
  let leave = 0

  function dismiss() {
    clearTimeout(timer)
    clearTimeout(leave)
    anchor = undefined
    if (card) {
      card.root.remove()
      card = undefined
      lookup('')
    }
  }
  function leaveSoon() {
    clearTimeout(leave)
    leave = window.setTimeout(dismiss, 160)
  }
  function loading(actions: HTMLElement) {
    const spinner = document.createElement('div')
    spinner.setAttribute('role', 'progressbar')
    spinner.setAttribute('aria-label', en() ? 'Loading' : '読み込み中')
    actions.replaceChildren(spinner)
  }
  function controls(name: string, actions: HTMLElement, action: ProfilePreview['action']) {
    actions.replaceChildren()
    if (!action) return
    function button(key: string, label: string, click?: () => void) {
      const el = document.createElement('button')
      el.type = 'button'
      el.dataset.action = key
      el.textContent = label
      el.disabled = !click
      el.onclick = (event) => {
        if (event.isTrusted && card?.actions === actions && actions.contains(el) && enabled() && !nativeCard())
          click?.()
      }
      actions.append(el)
      return el
    }
    function submit(value: ProfileAction) {
      loading(actions)
      act(name, value)
    }
    if (action === 'pending') return button('pending', en() ? 'Pending' : 'リクエスト済み')
    if (action === 'follow') return button('follow', en() ? 'Follow' : 'フォロー', () => submit('follow'))
    const following = en() ? 'Following' : 'フォロー中'
    const unfollow = en() ? 'Unfollow' : 'フォロー解除'
    const el = button('unfollow', following, () => {
      const question = document.createElement('strong')
      question.textContent = en() ? 'Unfollow @' + name + '?' : '@' + name + ' のフォローを解除しますか？'
      actions.replaceChildren(question)
      button('cancel', en() ? 'Cancel' : 'キャンセル', () => controls(name, actions, action))
      button('confirm', unfollow, () => submit('unfollow'))
    })
    el.onmouseenter = () => {
      el.textContent = unfollow
    }
    el.onmouseleave = () => {
      el.textContent = following
    }
  }
  function nativeCard() {
    const column = anchor?.closest('[data-shared-tile]')
    if (column || innerWidth > 360) return false
    const el = document.querySelector<HTMLElement>('[data-testid="HoverCard" i]')
    if (!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return false
    const shift = parseFloat(el.style.getPropertyValue('--deck-card-x')) || 0
    const delta = Math.max(6 - rect.left, Math.min(0, innerWidth - 6 - rect.right))
    if (Math.abs(delta) > 0.1) el.style.setProperty('--deck-card-x', shift + delta + 'px')
    return true
  }
  function identity(profile: HTMLAnchorElement, label?: string, image?: string) {
    if (label && !label.startsWith('@') && !profile.querySelector('b')) {
      const title = document.createElement('b')
      title.textContent = label
      profile.querySelector('span')?.before(title)
    }
    if (image?.startsWith('https://pbs.twimg.com/profile_images/') && !profile.querySelector('img')) {
      const avatar = new Image(48, 48)
      avatar.src = image
      avatar.alt = ''
      profile.prepend(avatar)
    }
  }
  function show(link: Element) {
    if (!enabled() || !link.isConnected || nativeCard() || !link.matches(':hover')) return dismiss()
    const info = profileAt(link)
    if (!info) return dismiss()
    const { post, author, name, label, image } = info
    const el = document.createElement('div')
    el.className = 'deck-profile'
    const profile = document.createElement('a')
    profile.href = '/' + name
    const actions = document.createElement('div')
    actions.className = 'deck-actions'
    loading(actions)
    const bio = document.createElement('div')
    bio.className = 'deck-bio'
    const rect = link.getBoundingClientRect()
    const column = link.closest('[data-shared-tile]')?.getBoundingClientRect()
    if (column) {
      el.style.left = column.left + column.width / 2 + 'px'
      el.style.maxWidth = Math.max(0, column.width - 12) + 'px'
    }
    const below = rect.bottom <= innerHeight / 2
    const inset = Math.ceil(below ? rect.bottom : innerHeight - rect.top) + 4
    el.style[below ? 'top' : 'bottom'] = inset + 'px'
    el.style.maxHeight = Math.max(50, innerHeight - inset - 36) + 'px'
    const background = getComputedStyle(document.body).backgroundColor
    if (background !== 'rgba(0, 0, 0, 0)') {
      el.style.backgroundColor = background
      el.style.setProperty('--deck-bg', background)
    }
    el.style.color = getComputedStyle(post.querySelector('[data-testid=tweetText]') ?? author ?? post).color
    el.style.setProperty('--deck-fg', el.style.color)
    const user = document.createElement('span')
    user.textContent = '@' + name
    profile.append(user, bio)
    identity(profile, label, image?.currentSrc)
    el.append(actions, profile)
    document.body.append(el)
    card = { root: el, name, actions, bio, profile }
    lookup(name, link)
  }
  window.addEventListener(
    'pointerover',
    (e) => {
      if (!e.isTrusted || e.pointerType !== 'mouse' || e.buttons || !(e.target instanceof Element)) return
      if (card?.root.contains(e.target) || anchor?.contains(e.target)) {
        clearTimeout(leave)
        return
      }
      if (card) leaveSoon()
      if (
        (e.target.closest('[data-shared-tile]')?.clientWidth ?? innerWidth) > 360 ||
        !enabled() ||
        e.target.closest('time,button,[role=button],[data-testid="HoverCard" i]')
      )
        return
      const author = authorPart(e.target)
      const link = author
        ? e.target.closest('a[href],span,b,' + header + ',' + avatar)
        : e.target.closest('a[href]')
      if (!link || (!author && !mentionName(link))) return
      dismiss()
      anchor = link
      timer = window.setTimeout(() => show(link), 650)
    },
    true,
  )
  window.addEventListener(
    'pointerout',
    (e) => {
      if (!anchor || !(e.target instanceof Node) || !(anchor.contains(e.target) || card?.root.contains(e.target)))
        return
      if (
        e.relatedTarget instanceof Node &&
        (anchor.contains(e.relatedTarget) || card?.root.contains(e.relatedTarget))
      )
        return
      if (!card) return dismiss()
      leaveSoon()
    },
    true,
  )
  for (const type of ['resize', 'blur', 'pagehide']) window.addEventListener(type, dismiss)
  window.addEventListener(
    'scroll',
    (e) => {
      if (e.target !== card?.root) dismiss()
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
    fill(handle: string, data?: ProfilePreview) {
      if (!card || card.name.toLowerCase() !== handle || nativeCard()) return
      const { name, actions, bio } = card
      if (data) {
        identity(card.profile, data.label, data.image)
        bio.textContent = data.text
        if (data.counts) {
          const counts = document.createElement('strong')
          counts.textContent = data.counts
          if (data.text) bio.append('\n')
          bio.append(counts)
        }
      } else {
        if (bio.textContent) bio.append('\n')
        bio.append(en() ? 'Could not verify status.' : 'フォロー状態を確認できませんでした。')
      }
      if (data?.action === 'unfollow' && actions.querySelector('[data-action=confirm]')) return
      controls(name, actions, data?.action)
    },
  }
}
