import { timelineHeads } from '@timelinedeck/dom/timeline-heads'
import type { Head } from '@timelinedeck/core/timeline-heads'
import type { GuestHost } from '@timelinedeck/core/layout'
import { resizeFrom } from '@timelinedeck/dom/column-resize'
import { profileCard, profileStyles } from './profile-card'
import { menuTarget } from './menu-target'
import {
  type GalleryHost,
  blurPhotos,
  closeMedia,
  compactMedia,
  enlargePhotos,
  openGallery,
  scanMedia,
  shrinkMedia,
} from './media'
import { priorButtons, priorStyles } from './prior'
import type { Display, Preferences } from '@timelinedeck/core/model'
import { judgeWords } from '@timelinedeck/core/words'
import { layoutPostText } from './post-layout'
import { postStyles } from './post-styles'
import { filterTimeline, receiveRegions } from './timeline-filter'

export type SharedPosts = {
  en: boolean
  prefs: Pick<
    Preferences,
    | 'siteFont'
    | 'siteFontFamilies'
    | 'fontSize'
    | 'shortcuts'
    | 'pageZoom'
    | 'prior'
    | 'mediaViewer'
    | 'download'
    | 'widePostText'
    | 'hideAds'
    | 'allowedWords'
    | 'blockedWords'
  >
  columns: Display[]
  resize: boolean[]
  saved?: Head[][]
}

// The official virtualizer can reuse an existing cell for a different post.
// Apply the ordinary guest rules before paint, only inside changed columns.
export function sharedPosts(
  report: (authors: string[][]) => void,
  send: (i: number, type: string, value: unknown) => void,
  saveMedia: GuestHost['saveMedia'],
  prepareQuote: () => Promise<boolean>,
) {
  let language = false,
    menu = false,
    previewIndex = 0,
    viewer = false
  const preview = profileCard(
    () => !menu && !viewer && !document.querySelector('[role=dialog]'),
    (handle, link) => {
      if (link) previewIndex = Number(link.closest<HTMLElement>('[data-shared-tile]')?.dataset.sharedTile)
      send(previewIndex, 'profile-preview', handle.toLowerCase())
    },
    (handle, action) => send(previewIndex, 'profile-' + action, handle.toLowerCase()),
    () => language,
  )
  window.addEventListener(
    'contextmenu',
    (event) => {
      if (!event.isTrusted || viewer || !(event.target instanceof Element)) return
      const tile = event.target.closest<HTMLElement>('[data-shared-tile]')
      if (!tile) return
      const target = menuTarget(event.target)
      if (!target) return
      event.preventDefault()
      event.stopImmediatePropagation()
      preview.close()
      send(Number(tile.dataset.sharedTile), 'post-menu', target)
    },
    true,
  )
  const heads = new Map<number, { feed: HTMLElement; nav: ReturnType<typeof timelineHeads> }>()
  let settings: SharedPosts['prefs']
  // Buttons may survive a reorder. Resolve the column at the time of input.
  const indexOf = (root: Element) => Number(root.parentElement?.getAttribute('data-shared-tile'))
  const host = (root: Element): GalleryHost => ({
    prepareQuote,
    saveMedia,
    send: (type, value) => send(indexOf(root), type, value),
  })
  function expansion(root: Element) {
    let scroll = 0
    return (open: boolean) => {
      viewer = open
      if (open) scroll = root.scrollTop
      else {
        root.scrollTop = scroll
        queueMicrotask(all)
      }
      preview.close()
      send(indexOf(root), 'expand', open ? '1' : '0')
    }
  }
  // A regular photo link would navigate the shared router away from all feeds.
  window.addEventListener(
    'click',
    (event) => {
      if (
        !settings?.mediaViewer ||
        viewer ||
        !event.isTrusted ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.shiftKey ||
        event.metaKey ||
        event.altKey ||
        !(event.target instanceof Element) ||
        event.target.closest('button,[role=button]')
      )
        return
      const photo = event.target.closest<HTMLElement>('[data-testid=tweetPhoto]')
      const root = photo?.closest('[data-shared-tile] .col')
      if (!root || !photo?.querySelector(':scope > .deck-enlarge-photo') || !photo.closest('a[href*="/photo/"]'))
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      openGallery(photo, language, settings.download, expansion(root), host(root))
    },
    true,
  )
  let sheet: HTMLStyleElement
  let columns: ((root: Element) => string[])[] = []
  let authors: string[][] = []
  let last = ''
  const selector = '[data-shared-tile] .col'
  const dirty = new Set<Element>()
  const flush = () => {
    for (const root of dirty) {
      if (!root.isConnected) continue
      const i = Number(root.parentElement?.getAttribute('data-shared-tile'))
      if (columns[i]) authors[i] = columns[i](root)
    }
    dirty.clear()
    preview.update()
    const value = JSON.stringify(authors)
    if (value !== last) {
      last = value
      report(authors)
    }
  }
  const all = () => {
    document.querySelectorAll(selector).forEach((root) => dirty.add(root))
    flush()
  }
  const observer = new MutationObserver((records) => {
    for (const change of records) {
      const el = change.target instanceof Element ? change.target : change.target.parentElement
      const root = el?.closest(selector)
      if (root) dirty.add(root)
      else
        for (const node of change.addedNodes) {
          if (!(node instanceof Element)) continue
          if (node.matches(selector)) dirty.add(node)
          node.querySelectorAll(selector).forEach((c) => dirty.add(c))
        }
    }
    if (dirty.size) flush()
  })
  return {
    preview,
    jump(i: number, key: 'top' | 'olderHead' | 'newerHead') {
      heads.get(i)?.nav.jump(key)
    },
    escape: () => closeMedia() || preview.close(),
    menu(open: boolean) {
      menu = open
      if (open) preview.close()
    },
    configure({ en, prefs, columns: displays, resize, saved }: SharedPosts) {
      language = en
      settings = prefs
      if (!prefs.mediaViewer) closeMedia()
      if (!sheet?.isConnected) {
        sheet = document.createElement('style')
        document.head.append(sheet)
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['lang', 'href', 'src', 'data-testid', 'aria-label', 'alt'],
        })
      }
      const css = [
        postStyles(en, prefs),
        priorStyles(prefs.prior),
        compactMedia,
        profileStyles,
        '[data-shared-tile]>.deck-head-up{top:calc(var(--deck-heading,52px) + 8px)!important}',
        prefs.mediaViewer ? enlargePhotos : '.deck-enlarge{display:none!important}',
        '[data-shared-tile]>.deck-resize-grip{position:absolute;inset:0 auto 0 0;width:6px;touch-action:none;cursor:col-resize;z-index:9996}.deck-resize-grip:hover,.deck-resize-grip:active{box-shadow:inset 2px 0 #1d9bf0aa}',
        '#deck-media, [data-shared-tile] video:popover-open{left:var(--deck-left,0px)!important;width:var(--deck-width,100%)!important}',
        'body:has(.deck-profile) [data-testid="HoverCard" i]{display:none!important}',
      ]
      for (const [i, entry] of heads) {
        if (i >= displays.length || !entry.feed.isConnected || indexOf(entry.feed) !== i) {
          entry.nav.dispose()
          heads.delete(i)
        }
      }
      authors = displays.map(() => [])
      columns = displays.map((display, i) => {
        if (!display.header)
          css.push(
            '[data-shared-tile="' +
              i +
              '"]{--deck-heading:0px} [data-shared-tile="' +
              i +
              '"]>.deck-heading{display:none!important} [data-shared-tile="' +
              i +
              '"]>.col{height:100vh!important}',
          )
        if (display.images?.blur) css.push('@scope ([data-shared-tile="' + i + '"]) {' + blurPhotos + '}')
        const judge = judgeWords(prefs, display.wordIds)
        return (root) => {
          const handles = filterTimeline(display, prefs.hideAds, en, judge, root)
          shrinkMedia(!!display.images?.shrink, en, root)
          layoutPostText(prefs.widePostText, root)
          if (prefs.prior) priorButtons(root, en, (url) => send(indexOf(root), 'prior', url))
          const tile = root.parentElement!
          const grip = tile.querySelector(':scope > .deck-resize-grip')
          if (resize[i] && !grip) {
            const handle = document.createElement('div')
            handle.className = 'deck-resize-grip'
            handle.setAttribute('aria-hidden', 'true')
            handle.onpointerdown = (e) => resizeFrom(e, (value) => send(indexOf(root), 'resize-column', value))
            tile.append(handle)
          } else if (!resize[i]) grip?.remove()
          if (prefs.mediaViewer) scanMedia(en, prefs.download, expansion(root), host(root), root)
          else root.querySelectorAll('.deck-enlarge').forEach((b) => b.remove())
          if (root instanceof HTMLElement) {
            const previous = heads.get(i)
            if (previous?.feed !== root) {
              previous?.nav.dispose()
              const nav = timelineHeads({
                feed: root,
                officialFeed: true,
                enabled: () =>
                  !viewer && !menu && !document.fullscreenElement && !document.querySelector('[role=dialog]'),
                en: () => language,
                shortcuts: () => settings.shortcuts,
                zoom: () => (settings.pageZoom ?? 100) / 100,
                save: (items) => send(i, 'heads', JSON.stringify(items)),
              })
              if (saved?.[i]) nav.restore(saved[i])
              heads.set(i, { feed: root, nav })
            }
            heads.get(i)?.nav.refresh()
          }
          return handles
        }
      })
      sheet.textContent = css.join('\n')
      all()
    },
    regions(results: Record<string, string>) {
      receiveRegions(results)
      all()
    },
  }
}

const selected = new WeakMap<Element, HTMLElement>()
export function sharedCommand(guest: ReturnType<typeof sharedPosts>, i: number, action: string) {
  if (action === 'escape') return void guest.escape()
  const tile = document.querySelector<HTMLElement>('[data-shared-tile="' + i + '"]')
  const c = tile?.querySelector<HTMLElement>('.col')
  if (!c) return
  if (action === 'focus') {
    c.tabIndex = -1
    c.focus({ preventScroll: true })
    return
  }
  if (action === 'top' || action === 'newerHead' || action === 'olderHead') return guest.jump(i, action)
  if (action === 'bottom') {
    selected.get(c)?.style.removeProperty('outline')
    selected.delete(c)
    c.scrollTo({ top: c.scrollHeight, behavior: 'instant' })
    return
  }
  const posts = [...c.querySelectorAll<HTMLElement>('article')].filter(
    (post) => !post.closest('[data-deck-filter]'),
  )
  let old = selected.get(c)
  const bounds = c.getBoundingClientRect()
  const visible = (el: HTMLElement) => {
    const box = el.getBoundingClientRect()
    return box.bottom > bounds.top && box.top < bounds.bottom
  }
  if (action === 'previous' || action === 'next') {
    const step = action === 'next' ? 1 : -1
    const index = old && posts.includes(old) && visible(old) ? posts.indexOf(old) + step : posts.findIndex(visible)
    const post = posts[Math.min(posts.length - 1, Math.max(0, index))]
    if (!post) return
    old?.style.removeProperty('outline')
    selected.set(c, post)
    post.style.outline = '2px solid #1d9bf0'
    post.scrollIntoView({ block: 'nearest' })
    return
  }
  const target =
    action === 'like'
      ? 'like unlike'
      : action === 'repost'
        ? 'retweet unretweet'
        : action === 'bookmark'
          ? 'bookmark removeBookmark'
          : ''
  if (target && (!old || !posts.includes(old) || !visible(old))) {
    old?.style.removeProperty('outline')
    old = posts.find(visible)
    if (old) {
      selected.set(c, old)
      old.style.outline = '2px solid #1d9bf0'
    }
  }
  if (target && old) {
    old
      .querySelector<HTMLElement>(
        target
          .split(' ')
          .map((id) => '[data-testid="' + id + '"]')
          .join(','),
      )
      ?.click()
  }
}
