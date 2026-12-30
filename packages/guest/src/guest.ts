import type { GuestConfig as Config, GuestHost } from '@timelinedeck/core/layout'
import type { GuestSignalType } from '@timelinedeck/core/guest-signals'
import {
  atBase,
  filtersPosts,
  followsTimeline,
  hasPageHeader,
  isHandle,
  kindOf,
  listId,
  postUrl,
  priorQuery,
  queryUrl,
  reloadStatus,
  shortcut,
  webUrl,
  type PostMenuTarget,
} from '@timelinedeck/core/model'
import { browserCommand, keyAction } from '@timelinedeck/core/shortcuts'
import { scanMedia, closeMedia, shrinkMedia, compactMedia, blurPhotos, enlargePhotos } from './media'
import { createPriorIcon } from '@timelinedeck/dom/prior-icon'
import { overlayScrollbar } from '@timelinedeck/dom/scrollbar'
import { selectedPostText } from '@timelinedeck/dom/selection'
import { siteFontFamily } from '@timelinedeck/dom/site-font'
import { timelineHeads } from '@timelinedeck/dom/timeline-heads'
import { decodeCover, releaseCoverStyles, timelineCover } from './timeline-cover'
import { type Head } from '@timelinedeck/core/timeline-heads'
import { filterTimeline, receiveRegions, tweetText } from './timeline-filter'
import { judgeWords, type WordJudge } from '@timelinedeck/core/words'
import { homeTab } from './home-tabs'
import { layoutPostText } from './post-layout'
import { profileCard, profileStyles } from './profile-card'
import { showResizeGrip } from '@timelinedeck/dom/column-resize'
import { acknowledgeNotifications, firstNotification, notificationBadge } from './notifications'

let host: GuestHost
let sharedRenderer = false
let config: Config | undefined
const send = (type: GuestSignalType, value = '') => host.send(type, value)
const last = new Map<string, string>()
function changed(type: GuestSignalType, value: string) {
  if (last.get(type) !== value) {
    last.set(type, value)
    send(type, value)
  }
}
let hovering = false,
  overHeader = false,
  menuOpen = false,
  leaveTimer = 0,
  selected: HTMLElement | undefined
const interacting = () => hovering || overHeader || menuOpen
function pointerChanged() {
  // The column header and the X page belong to separate native views.
  // Crossing their boundary must not briefly release a pending refresh.
  clearTimeout(leaveTimer)
  if (interacting()) {
    changed('pointed', '1')
    if (!held) rememberPost()
  } else {
    held = undefined
    leaveTimer = window.setTimeout(() => changed('pointed', '0'), 120)
  }
}
let sheet: HTMLStyleElement
let scheduled = false
const get = (selector: string, node: ParentNode = document) => node.querySelector<HTMLElement>(selector)
// The native view temporarily widens for media. Restore the same post after X lays out at column width again.
function readingPosition(target?: Element) {
  const article =
    target?.closest('article') ??
    Array.from(document.querySelectorAll('article')).find((el) => el.getBoundingClientRect().bottom > 0)
  return {
    article,
    link: article?.querySelector('time')?.closest('a')?.href,
    url: location.href,
    top: article?.getBoundingClientRect().top,
    y: scrollY,
    time: Date.now(),
  }
}
let position: ReturnType<typeof readingPosition> | undefined
let clicked: typeof position
let held: typeof position
let pendingWheel = 0
let wheelFrame = 0
let refreshOrigin: (ReturnType<typeof readingPosition> & { wheel?: number; known?: Set<string> }) | undefined
let cover: HTMLElement | undefined
const localCovers = new WeakSet<Node>()
// Any command that ends a refresh also drops a capture that is still decoding.
let captureVersion = 0
let anchoredTop = 0
let lastShift: { y: number; by: number; until: number } | undefined
function clearShift() {
  lastShift = undefined
}
// After scrolling a captured frame, the live view may not have received mouseenter yet.
function trackingPost() {
  return interacting() || (readingOlder && !!held)
}
// X can apply the same offset one task after we have already anchored
// the post. Undo only that exact second move, never a reader's input.
function undoRepeatedShift() {
  const shift = lastShift
  if (!shift || scrollY === shift.y) return
  clearShift()
  if (
    !trackingPost() ||
    position ||
    refreshOrigin ||
    config?.expanded ||
    held?.top === undefined ||
    held.url !== location.href ||
    performance.now() > shift.until ||
    Math.abs(scrollY - shift.y - shift.by) >= 1
  )
    return
  const post = postFor(held)
  if (post && Math.abs(post.getBoundingClientRect().top - held.top + shift.by) < 1)
    window.scrollTo({ top: shift.y, behavior: 'instant' })
}
// X can finish an earlier request after the pointer enters. Anchor the
// visible post, not the page's scroll offset, across insertions and reflow.
function rememberPost(target?: Element) {
  if (!trackingPost() || position || refreshOrigin || config?.mode !== 'column' || config.expanded) return
  held = readingPosition(target)
}
function postFor(saved: NonNullable<typeof held>) {
  const link = (el: Element) => el.querySelector('time')?.closest('a')?.href
  if (saved.article?.isConnected && (!saved.link || link(saved.article) === saved.link)) return saved.article
  if (saved.link) return Array.from(document.querySelectorAll('article')).find((el) => link(el) === saved.link)
}
function keepPostInPlace() {
  if (notificationStart) {
    // A virtualized row can move the viewport during layout, before the scroll event.
    if (scrollY > 0) alignNotifications()
    return
  }
  if (refreshOrigin || position || config?.expanded || !trackingPost()) return
  if (held?.top === undefined) return rememberPost()
  const el = postFor(held)
  // X can change the URL and shift the same row in one step. Taking a new
  // position here would mistake that shift for the reader's own scrolling.
  if (held.url !== location.href && (!el || el !== held.article)) return rememberPost()
  if (!el) return
  const viewportDelta = el.getBoundingClientRect().top - held.top
  const layoutDelta = viewportDelta + scrollY - held.y
  if (Math.abs(layoutDelta) < 1) return
  // X may have applied part or all of its own offset in the wheel's frame.
  // Preserve the requested movement relative to the post, counting it only once.
  let delta = scrollbar?.dragging ? layoutDelta : viewportDelta
  if (pendingWheel && scrollY !== held.y && Math.abs(viewportDelta) >= 1) {
    delta = viewportDelta + pendingWheel
    pendingWheel = 0
  }
  if (Math.abs(delta) >= 1) {
    const before = scrollY
    window.scrollTo({ top: before + delta, behavior: 'instant' })
    lastShift = { y: scrollY, by: scrollY - before, until: performance.now() + 1800 }
    // Catch a pending X update before paint, even if scroll events are throttled.
    queueMicrotask(undoRepeatedShift)
  }
  // A post held under the pointer can rejoin the live timeline when the pointer leaves.
  if (held.y <= 5 || held.y === anchoredTop) anchoredTop = scrollY
  held = readingPosition(el)
}
function restoreScroll(saved: ReturnType<typeof readingPosition>, anchorPost: boolean) {
  const article = anchorPost && postFor(saved)
  const top =
    article && saved.top !== undefined ? scrollY + article.getBoundingClientRect().top - saved.top : saved.y
  window.scrollTo({ top, behavior: 'instant' })
}
function restorePosition() {
  const saved = position
  if (!saved) return
  const restore = () => {
    if (position !== saved || config?.expanded) return
    restoreScroll(saved, true)
  }
  restore()
  // Wait for the native resize and X's responsive layout without scrolling again after user input.
  const finish = () => {
    if (position !== saved || config?.expanded) return
    restore()
    if (saved.y > 5 && scrollY > 5) readingOlder = true
    position = undefined
  }
  requestAnimationFrame(() => requestAnimationFrame(finish))
  window.setTimeout(finish, 200)
}
function expandMedia(open: boolean, target: HTMLElement) {
  held = undefined
  if (open) position = readingPosition(target)
  send('expand', open ? '1' : '0')
  if (!open && !config?.expanded) restorePosition()
}
const editing = () => !!get('textarea:focus,input:focus,[contenteditable="true"]:focus,[role="textbox"]:focus')
function drafting() {
  if (editing() || get('[data-testid^="tweetTextarea_"][contenteditable="true"]')?.innerText.trim()) return 'draft'
  if (get('[aria-modal="true"],[role="dialog"]')) return 'dialog'
}

// Home can render the add-timeline control next to the tabs, outside the nav.
const homeHeader = '[data-deck-home-header]'
function markHomeHeader() {
  const root = get('[data-testid=primaryColumn]') || get('main')
  if (!root) return
  const protectedContent =
    'article, [role=dialog], [role=feed], [data-testid=tweetTextarea_0], [data-testid=toolBar], [data-testid=sidebarColumn]'
  const content =
    protectedContent +
    ', section[role=region], [data-testid=cellInnerDiv], [aria-label^="Timeline:" i], [aria-label^="タイムライン:"]'
  const marks = new Set<Element>()
  // Skip entire post subtrees, even when a post quotes the label of an X control.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (node) =>
      (node as Element).matches(protectedContent) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  })
  const addLabel = /^(?:タイムライン(?:を)?追加|Add (?:a |new )?timeline)$/i
  const controls: Element[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node as HTMLElement
    if (el.matches('[role=tablist], [data-testid*=addTimeline i]')) controls.push(el)
    else if (
      [el.getAttribute('aria-label'), el.getAttribute('title'), el.childElementCount ? '' : el.textContent].some(
        (s) => addLabel.test(s?.trim() || ''),
      )
    )
      controls.push(el.closest('button, [role=button], a[href]') || el)
  }
  for (const el of new Set(controls)) {
    let target = el
    for (let parent = el.parentElement; parent && parent !== root; parent = parent.parentElement) {
      if (parent.matches(content) || parent.querySelector(content)) break
      const position = getComputedStyle(parent).position
      if (
        parent.matches('header, nav, [data-testid=TopNavBar]') ||
        position === 'sticky' ||
        position === 'fixed' ||
        (parent.childElementCount === 1 && target === parent.firstElementChild) ||
        controls.some((other) => !el.contains(other) && parent.contains(other))
      )
        target = parent
    }
    marks.add(target)
  }
  for (const el of root.querySelectorAll(homeHeader))
    if (!marks.has(el)) el.removeAttribute('data-deck-home-header')
  for (const el of marks) el.setAttribute('data-deck-home-header', '')
}

function listName() {
  const root = get('[data-testid=primaryColumn]') || get('main') || document.body
  const ignore = 'article, [data-testid=tweet], [role=dialog], [data-testid=sidebarColumn], [role=complementary]'
  function clean(text: string | null | undefined) {
    const name = text?.replace(/\s+/g, ' ').trim()
    if (
      !name ||
      /^(?:X|Twitter|Lists?|リスト|ホーム|Home|Timeline|タイムライン|Loading|読み込み中|通知|Notifications|ポスト|Posts|おすすめユーザー|Who to follow)(?:…|\.{3})?$/i.test(
        name,
      )
    )
      return ''
    return name.slice(0, 160)
  }
  function heading(node: ParentNode, selector: string) {
    for (const el of node.querySelectorAll(selector)) {
      if (el.closest(ignore)) continue
      let name = el.textContent
      if (el.querySelector('img[alt]')) {
        const copy = el.cloneNode(true) as Element
        for (const img of copy.querySelectorAll<HTMLImageElement>('img[alt]')) img.replaceWith(img.alt)
        name = copy.textContent
      }
      const found = clean(name) || clean(el.getAttribute('aria-label'))
      if (found) return found
    }
    return ''
  }
  // The compact navigation bar can be outside primaryColumn, and its heading
  // can have no aria-level. The page header may be hidden by our own CSS.
  const specific = heading(
    document,
    '[data-testid=listName i], [data-testid=listTitle i], [data-testid=TopNavBar] :is(h1,h2,[role=heading])',
  )
  if (specific) return specific
  for (const region of root.querySelectorAll('[aria-label^="Timeline" i], [aria-label^="タイムライン"]')) {
    if (region.closest(ignore)) continue
    const label = clean(
      region.getAttribute('aria-label')?.match(/^(?:Timeline|タイムライン)\s*[:：]\s*(.+)/i)?.[1],
    )
    if (label) return label
  }
  const title = clean(document.title.replace(/^\(\d+\+?\)\s*/, '').replace(/\s*[/|]\s*(?:X|Twitter)$/i, ''))
  return (
    heading(root, 'header :is(h1,h2,[role=heading]), h1, [role=heading][aria-level="1"]') ||
    title ||
    heading(root, 'h2, [role=heading]')
  )
}

let activeList: string | undefined
let scrollbar: ReturnType<typeof overlayScrollbar> | undefined
let heads: ReturnType<typeof timelineHeads> | undefined
let preview: ReturnType<typeof profileCard> | undefined
let savedHeads: Head[] | undefined
const notificationsPage = () => /^\/notifications(?:\/mentions)?\/?$/.test(location.pathname)
// Establish a separate baseline in every document, including after
// a reload. The first count is already covered by the initial page load.
let lastUnread: number | undefined
let unreadOnRow: Element | null = null
function observeUnread() {
  const badge = notificationBadge()
  if (config?.watchNotifications && badge) {
    if (lastUnread !== undefined && badge.count > lastUnread) {
      if (kindOf(config.url) === 'notifications') unreadOnRow = firstNotification()
      send('notifications-increased', String(badge.count))
    }
    if (!badge.count) unreadOnRow = null
    lastUnread = badge.count
  }
  return badge
}

let notificationStart: string | undefined
function stopNotificationStart() {
  if (!notificationStart) return
  notificationStart = undefined
  window.removeEventListener('scroll', alignNotifications, true)
}

function resetList(row?: Element | null) {
  // A scrollable list can be offset even when the document is at zero.
  for (let el = row?.parentElement; el && el !== document.scrollingElement; el = el.parentElement) {
    if (el.scrollTop > 0) el.scrollTo({ top: 0, behavior: 'instant' })
  }
}
// X can restore an offset after a hidden column becomes visible, long after
// the first row arrived. Keep the initial route at the top until reader input.
function alignNotifications() {
  if (!notificationStart) return
  if (location.pathname !== notificationStart || config?.expanded || position) return stopNotificationStart()
  resetList(firstNotification())
  if (scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'instant' })
    scrollbar?.resetAfterRestore()
    rememberPost()
  }
}

let textFrame = 0
let alignFirstPost = false
let judge: WordJudge | undefined
function layoutText() {
  textFrame = 0
  if (!config) return
  const authors = filterTimeline(
    config.mode === 'column' ? config.display : undefined,
    config.prefs.hideAds,
    config.en,
    judge,
  )
  if (config.lookupRegions) changed('region-requests', JSON.stringify(authors))
  shrinkMedia(config.mode === 'column' && !!config.display.images?.shrink, config.en)
  layoutPostText(!!config.prefs.widePostText)
  // Local filters run before paint in the live viewport. Align the first
  // matching row once, without waiting for a stationary X page offscreen.
  if (alignFirstPost && !config.initial && atBase(location.href, config.url)) {
    const first = firstPost(true)
    if (first) {
      alignFirstPost = false
      resetList(first)
      showTop()
      followBatch()
    }
  }
  keepPostInPlace()
}
function scheduleTextLayout() {
  if (textFrame || !config || !['column', 'search'].includes(config.mode)) return
  textFrame = requestAnimationFrame(layoutText)
}

// A pending author can displace the first matching post. Rows after that
// post can finish independently.
function firstPost(filtered: boolean): Element | null | undefined {
  const root = get('[data-testid=primaryColumn]') || get('main') || document.body
  for (const post of root.querySelectorAll(filtered ? 'article[data-testid=tweet]' : 'article')) {
    const state = post.closest('[data-deck-filter]')?.getAttribute('data-deck-filter')
    if (state === 'hide') continue
    if (state === 'pending') return null
    if (filtered && !post.getClientRects().length) continue
    return post
  }
}
function headLayout() {
  // Flush even in a view with suspended frames.
  if (textFrame) {
    cancelAnimationFrame(textFrame)
    layoutText()
  }
  const filtered =
    !!config && filtersPosts(config.display, config.prefs.hideAds) && atBase(location.href, config.url)
  const first = firstPost(filtered)
  if (first === null) return null
  if (filtered) resetList(first)
  const rect = first?.getBoundingClientRect()
  return [first?.querySelector('time')?.closest('a')?.href, rect?.top, rect?.height].join('|')
}

function afterPaint(callback: () => void) {
  // A completely hidden native view can have its animation frames suspended.
  let fired = false
  const once = () => {
    if (fired) return
    fired = true
    clearTimeout(timeout)
    callback()
  }
  const timeout = window.setTimeout(once, 300)
  requestAnimationFrame(() => requestAnimationFrame(once))
}

let checkingFrame = false
function prepareFrame() {
  if (!config || checkingFrame || (config.staging && document.readyState !== 'complete')) return
  const filtered = filtersPosts(config.display, config.prefs.hideAds) && atBase(location.href, config.url)
  if (!filtered && last.get('rendered') === '1') return
  const root = get('[data-testid=primaryColumn]') || get('main') || document.body
  const timeline = location.pathname === '/home' || !!listId(location.href) || location.pathname === '/search'
  const result = get(
    'article, [data-testid=emptyState], [data-testid=empty_state_header_text], [data-testid=UserCell], [data-testid=ListCell]',
    root,
  )
  // A login prompt or error must remain accessible on the initial load.
  if (!result && (timeline || !root.textContent?.trim() || get('[role=progressbar], [aria-busy=true]', root))) {
    if (
      !config.initial ||
      (filtered &&
        !get(
          '[role=alert], [role=dialog], [data-testid=loginButton], [data-testid=error-detail], [data-testid=retry]',
        ))
    )
      return
  }
  if (config.staging && last.get('rendered') !== '1') applyDisplay()
  if (filtered) showTop()
  const head = headLayout()
  if (head === null) {
    changed('rendered', '0')
    return
  }
  checkingFrame = true
  afterPaint(() => {
    checkingFrame = false
    if (!config?.initial && !config?.staging) return
    if (head !== headLayout() || (filtered && scrollY)) {
      changed('rendered', '0')
      schedule()
      return
    }
    if (filtered) followBatch()
    alignFirstPost = false
    changed('rendered', '1')
  })
}

function applyDisplay() {
  if (!config || !document.head) return
  const { display, mode, prefs } = config
  const column = mode === 'column'
  if (column && !preview)
    preview = profileCard(
      () =>
        !!config?.visible &&
        !config.staging &&
        !config.initial &&
        !config.paused &&
        !config.expanded &&
        !menuOpen &&
        !document.fullscreenElement &&
        !get('[role=dialog]'),
      (handle) => send('profile-preview', handle.toLowerCase()),
      (handle, action) => send(`profile-${action}`, handle.toLowerCase()),
      () => !!config?.en,
    )
  preview?.update()
  showResizeGrip(column && !!config.resizeLeft && !config.expanded && !config.staging, (value) =>
    send('resize-column', value),
  )
  if (column && !scrollbar && document.body && document.scrollingElement instanceof HTMLElement)
    scrollbar = overlayScrollbar(document.scrollingElement)
  if (column && !heads && document.body && document.scrollingElement) {
    heads = timelineHeads({
      enabled: () =>
        !!config &&
        !config.expanded &&
        !config.staging &&
        !config.initial &&
        !position &&
        !refreshOrigin &&
        atBase(location.href, config.url) &&
        !document.fullscreenElement &&
        !get('[role=dialog]'),
      en: () => !!config?.en,
      shortcuts: () => config?.prefs.shortcuts,
      zoom: () => (config?.prefs.pageZoom ?? 100) / 100,
      anchoredTop: () => anchoredTop,
      save: (items) => send('heads', JSON.stringify(items)),
      buttons: (up, down) => changed('head-buttons', (up ? 'u' : '') + (down ? 'd' : '')),
      beforeJump: prepareJump,
      afterJump: () => rememberPost(),
    })
    if (savedHeads) heads.restore(savedHeads)
    savedHeads = undefined
  }
  const kind = kindOf(location.href)
  if (kind !== 'home' || display.header) {
    for (const el of document.querySelectorAll(homeHeader)) el.removeAttribute('data-deck-home-header')
  } else if (column) markHomeHeader()
  // Remove only our own hiding rules when a switch is on. X owns its responsive layout.
  const css = [
    column ? profileStyles : '',
    `[data-deck-filter=hide]{display:none!important}
    [data-deck-filter=pending]{overflow:hidden!important;height:36px!important;display:block!important;text-align:center}
    [data-deck-filter=pending]>*{display:none!important}
    [data-deck-filter=pending]::before{content:"${config.en ? 'Checking region…' : '国・地域を確認中…'}";font:13px/36px system-ui;opacity:.65}
    [data-deck-region]::after{content:" · " attr(data-deck-region);font-size:.9em;opacity:.88}`,
    '[data-deck-stem]{translate:var(--deck-stem-shift) 0!important}',
    '[data-deck-wide]{margin-left:calc(-1 * var(--deck-indent))!important;width:calc(100% + var(--deck-indent))!important;max-width:calc(100% + var(--deck-indent))!important;padding-top:var(--deck-gap)!important}',
    '[data-deck-notice]{clip-path:inset(100%)!important;pointer-events:none!important}[data-deck-notice=row]{position:absolute!important}',
    '[data-deck-active]{outline:2px solid #1d9bf0!important;outline-offset:-2px}',
    '.deck-resize-grip{position:fixed;inset:0 auto 0 0;width:6px;touch-action:none;cursor:col-resize;z-index:2147483646}.deck-resize-grip:hover,.deck-resize-grip:active{box-shadow:inset 2px 0 #1d9bf0aa}',
    column
      ? 'html{scrollbar-width:none!important;scrollbar-gutter:auto!important} [data-testid=primaryColumn]{border-inline-width:0!important}'
      : 'html{scrollbar-width:thin}',
    prefs.siteFont && (column || mode === 'search')
      ? `body :is(div, span, a, p, strong, b, small, time, label, button, input, textarea, select, h1, h2, h3):not([class^="deck-"], [class^="deck-"] *, #deck-media, #deck-media *) {font-family:${siteFontFamily(prefs)}!important}`
      : '',
    prefs.fontSize && (column || mode === 'search')
      ? `[data-testid=tweetText], [data-testid=tweetText] :is(span, a) {
          font-size:${prefs.fontSize}px!important; line-height:1.55!important
        }`
      : '',
    mode !== 'login' && !display.sidebar
      ? `header[role=banner], [data-testid=sidebarColumn], nav[data-testid=BottomBar] {
          display:none!important
        }
        main[role=main], main[role=main]>div, [data-testid=primaryColumn] {
          width:100%!important;max-width:100%!important;min-width:0!important
        }`
      : '',
    column && !display.composer && kind === 'home'
      ? `main :is(.r-1h8ys4a, [data-testid=toolBar], [data-testid=tweetTextarea_0],
          div:has(>div>div>div>div>[data-testid=tweetTextarea_0])):not([role=dialog] *, article *) {
          display:none!important
        }`
      : '',
    column && !display.header && hasPageHeader(kind)
      ? `[data-deck-home-header], :is(main, [data-testid=primaryColumn]) :is(header, [data-testid=TopNavBar], nav:has([role=tablist]),
          [data-testid=primaryColumn] div:has(>div>div>div>div>div>:is([data-testid=settingsAppBar],[data-testid=app-bar-back])),
          [data-testid=cellInnerDiv]:has(a[href*="/i/lists/"][href$="/members"]),
          div:has(>a[href$="/header_photo"])):not(article *, [role=dialog] *, [role=banner],
          [data-testid=sidebarColumn] *, [data-testid=primaryColumn]) {
          display:none!important
        }`
      : '',
    '.deck-prior{margin-left:5px;padding:0 4px;border:none;cursor:pointer;color:inherit;background:transparent;font-size:15px;opacity:.6}.deck-prior:hover{color:#1d9bf0;opacity:1}',
    '.deck-prior svg{width:15px;height:15px;vertical-align:middle;pointer-events:none}',
    !prefs.prior ? '.deck-prior{display:none}' : '',
    prefs.mediaViewer ? enlargePhotos : '.deck-enlarge{display:none!important}',
    column && display.images?.blur ? blurPhotos : '',
    column && display.images?.shrink ? compactMedia : '',
  ].join('\n')
  if (!sheet?.isConnected) {
    sheet = document.createElement('style')
    document.head.append(sheet)
  }
  if (sheet.textContent !== css) sheet.textContent = css
  maskNotices()
  scheduleTextLayout()
}

// Resolve only named controls offered by X. Never read the contents of login or verification fields.
const authLabels: Record<string, RegExp> = {
  app: /^(?:認証(?:アプリ|アプリケーション)(?:を使う|を使用|で認証)?|(?:use (?:an? |your )?)?authenticat(?:ion|or) app)$/i,
  sms: /^(?:(?:ショートメール|テキストメッセージ)(?:\s*[（(]SMS[）)])?|SMS(?:で認証|を使う)?|(?:use )?text message(?: \(sms\))?)$/i,
  backup: /^(?:バックアップコード(?:を使う|を使用(?:する)?|を入力)?|(?:enter |use )?(?:a |your )?backup code)$/i,
  password:
    /^(?:パスワード(?:でログイン|を使う|を使用する|を入力)|(?:use|enter) (?:a |your )?password(?: instead)?)$/i,
  phone: /^(?:電話番号で(?:続ける|ログイン)|(?:continue|sign in) with (?:a |your )?phone(?: number)?)$/i,
  google: /^(?:Google\s*で(?:続ける|ログイン)|(?:continue|sign in) with google)$/i,
  apple: /^(?:Apple\s*で(?:続ける|ログイン)|(?:continue|sign in) with apple)$/i,
  other:
    /^(?:(?:他|ほか|別)の(?:方法で?の2要素認証|(?:2要素)?(?:認証)?方法)(?:を(?:選択(?:してください|する)?|使う|試す)|で(?:ログイン|認証))?|(?:choose|select|try|use) (?:another|a different) (?:(?:two-factor |2fa )?authentication )?(?:method|way|option))$/i,
}
function loginChoices() {
  const options = new Map<string, HTMLElement>()
  const root = get('[role=dialog]') || document
  for (const button of root.querySelectorAll<HTMLElement>(
    'button, a, [role=button], [role=radio], [role=menuitem], label',
  )) {
    if (button.matches(':disabled,[aria-disabled=true]') || !button.checkVisibility() || button.closest('article'))
      continue
    const labels = [button.getAttribute('aria-label'), button.innerText?.split('\n')[0]]
    for (const [name, pattern] of Object.entries(authLabels)) {
      if (labels.some((label) => pattern.test(label?.trim().replace(/[。.]$/, '') || '')) && !options.has(name))
        options.set(name, button)
    }
  }
  const fields = [
    ...root.querySelectorAll<HTMLInputElement>('input[type=email],input[type=text],input:not([type])'),
  ].filter((input) => input.checkVisibility() && !input.disabled && !input.readOnly)
  const email = fields.find(
    (input) =>
      input.matches('input[autocomplete~=username],input[autocomplete~=email],input[type=email]') ||
      [input.placeholder, input.getAttribute('aria-label'), input.closest('label')?.textContent].some((label) =>
        /メールアドレス|ユーザー名|email|username/i.test(label || ''),
      ),
  )
  if (email) options.set('email', email)
  else if (fields.length === 1 && options.has('phone') && options.has('apple')) options.set('email', fields[0])
  // The Google button can be a separate frame. Leave the actual sign-in gesture to its owner.
  const google = get('iframe[src^="https://accounts.google.com/"]', root)
  if (google?.checkVisibility()) options.set('google', google)
  return options
}

// Only use X's account switcher, never an author in the timeline. The shell
// receives a small local image and keeps its existing image security policy.
const accountSwitcher = '[data-testid=SideNav_AccountSwitcher_Button]'
let avatarSource = ''
function scanAvatar(handle: string) {
  const avatar = document.querySelector<HTMLImageElement>(
    `${accountSwitcher} [data-testid="UserAvatar-Container-${handle}" i] img`,
  )
  const src = avatar?.currentSrc || avatar?.src
  if (!src || src === avatarSource || !src.startsWith('https://pbs.twimg.com/profile_images/')) return
  avatarSource = src
  const image = new Image()
  image.crossOrigin = 'anonymous'
  image.referrerPolicy = 'no-referrer'
  image.onload = () => {
    if (avatarSource !== src || last.get('identity') !== handle) return
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(image, 0, 0, 32, 32)
    changed('avatar', handle + ' ' + canvas.toDataURL())
  }
  image.onerror = () => {
    if (avatarSource === src && last.get('identity') === handle) changed('avatar', handle + ' ')
  }
  image.src = src
}

// The same /home URL serves both tabs. Apply the choice per document
// and column, leaving subsequent clicks on X's visible tabs alone.
let homeSelection:
  { tab: NonNullable<Config['display']['homeTab']>; clicks: number; next: number; done: boolean } | undefined
function selectHomeTab(c: Config) {
  if (c.mode !== 'column' || location.pathname !== '/home' || !atBase(location.href, c.url)) {
    homeSelection = undefined
    return false
  }
  const desired = c.display.homeTab ?? 'forYou'
  if (homeSelection?.tab !== desired) homeSelection = { tab: desired, clicks: 0, next: 0, done: false }
  if (homeSelection.done || c.paused || (!c.visible && !c.staging) || c.expanded || drafting()) return false
  const tab = homeTab(desired)
  if (!tab || !tab.hasAttribute('aria-selected') || tab.matches('[aria-disabled=true],:disabled')) return false
  // Clicking an already selected For you tab can open the snooze dialog.
  if (tab.getAttribute('aria-selected') === 'true') {
    homeSelection.done = true
    return false
  }
  // X can render the tabs before wiring their handlers. Confirm selection
  // before handing off a staged reload, but never keep clicking indefinitely.
  if (performance.now() >= homeSelection.next) {
    if (homeSelection.clicks >= 2) {
      homeSelection.done = true
      return false
    }
    homeSelection.clicks++
    homeSelection.next = performance.now() + 1500
    tab.click()
  }
  schedule()
  return true
}
function scan() {
  scheduled = false
  if (!config || !document.body) return
  if (selectHomeTab(config)) return
  const { mode, prefs, en } = config
  // Virtualized rows may have had no size on their first animation frame.
  if (prefs.widePostText && (mode === 'column' || mode === 'search')) layoutPostText(true)
  alignNotifications()
  if (config.staging || config.initial) return prepareFrame()
  const handle =
    get('a[data-testid=AppTabBar_Profile_Link]')?.getAttribute('href')?.split('/')[1] ||
    get(accountSwitcher)?.innerText.match(/@(\w+)/)?.[1]
  if (handle && isHandle(handle)) {
    changed('identity', handle)
    scanAvatar(handle)
  }
  if (mode === 'login') {
    const methods = loginChoices()
    const keyPrompt = [...document.querySelectorAll('h1,h2,[role=heading]')].some((el) =>
      /セキュリティキー|パスキー|security key|passkey/i.test(el.textContent || ''),
    )
    const prompt = keyPrompt || ['app', 'sms', 'backup'].filter((id) => methods.has(id)).length >= 2
    changed('auth-options', (prompt ? 'prompt,' : '') + [...methods.keys()].join(','))
  }
  if (mode !== 'column') return
  preview?.update()
  heads?.refresh()
  if (config.watchNotifications) observeUnread()
  if (!config.display.header && kindOf(location.href) === 'home') markHomeHeader()
  const currentList = listId(location.href)
  if (activeList !== currentList) {
    activeList = currentList
    last.delete('listName')
  }
  if (currentList && !config.paused) {
    const name = listName()
    if (name) changed('listName', name)
  }
  if (prefs.prior)
    for (const stamp of document.querySelectorAll('article a[href*="/status/"] time')) {
      const anchor = stamp.closest('a')!
      if (anchor.nextElementSibling?.classList.contains('deck-prior')) continue
      const name = anchor.pathname.split('/')[1]
      const time = Math.floor(Date.parse(stamp.getAttribute('datetime') || '') / 1000)
      if (!isHandle(name) || !time) continue
      const button = document.createElement('button')
      button.className = 'deck-prior'
      button.title = en ? 'Find this author’s earlier posts and reposts' : 'この投稿者の直前のポスト・リポストを検索'
      button.setAttribute('aria-label', button.title)
      button.append(createPriorIcon())
      button.onclick = (e) => {
        e.stopPropagation()
        e.preventDefault()
        if (e.isTrusted) send('prior', queryUrl(priorQuery(name, time), true))
      }
      anchor.after(button)
    }
  if (prefs.mediaViewer) scanMedia(en, prefs.download, expandMedia, host)
}
function schedule() {
  if (!scheduled) {
    scheduled = true
    setTimeout(scan, 180)
  }
}
const noticeText =
  /^(?:(?:[\d,]+\+?件の(?:新しい|新着)?|新しい|新着)ポストを表示(?:する)?|[\d,]+件のポスト|Show(?:[\d,]+\+?)?(?:new)?posts?)$/i
const noticeSelector = '[role=button],button'
function isNotice(button: HTMLElement) {
  return (
    !button.closest('article,[role=dialog]') &&
    [button.textContent, button.getAttribute('aria-label')].some(
      (text) => text && noticeText.test(text.normalize('NFKC').replace(/[\s\u200e\u200f]/g, '')),
    )
  )
}

function autoFollows(c: Config) {
  return c.prefs.rateReservePercent !== 100 && followsTimeline(c.url, c.display.refreshSeconds)
}

// The notice can appear before capturePage(), or partway through a slow
// request. Suppress it before paint, without disabling X's own click handler
// or making the site's already-transparent placeholder look active.
function maskNotices(mutations?: MutationRecord[]) {
  const enabled =
    config?.mode === 'column' &&
    autoFollows(config) &&
    atBase(location.href, config.url) &&
    (!readingOlder || !!refreshOrigin)
  if (!enabled) {
    if (!mutations)
      for (const el of document.querySelectorAll('[data-deck-notice]')) el.removeAttribute('data-deck-notice')
    return
  }
  const mark = (button: HTMLElement) => {
    if (!button.closest('main') || !isNotice(button)) {
      button.removeAttribute('data-deck-notice')
      return
    }
    if (!button.hasAttribute('data-deck-notice')) {
      const flow = ['static', 'relative'].includes(getComputedStyle(button).position)
      button.setAttribute('data-deck-notice', flow ? 'row' : 'overlay')
    }
  }
  if (!mutations) {
    document.querySelectorAll<HTMLElement>('main [role=button],main button').forEach(mark)
    return
  }
  for (const mutation of mutations) {
    const target = mutation.target instanceof Element ? mutation.target : mutation.target.parentElement
    const button = target?.closest<HTMLElement>(noticeSelector)
    if (button) mark(button)
    for (const node of mutation.addedNodes) {
      if (!(node instanceof HTMLElement) || node.closest('article')) continue
      if (node.matches(noticeSelector)) mark(node)
      else node.querySelectorAll<HTMLElement>(noticeSelector).forEach(mark)
    }
  }
}
function newPostsButton() {
  for (const button of document.querySelectorAll<HTMLElement>('main [role=button],main button')) {
    if (
      isNotice(button) &&
      !button.closest('[aria-hidden=true],[aria-disabled=true],:disabled') &&
      button.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      return button
  }
  return null
}
let readingOlder = false
let firstAtTop: typeof position
let lastNotice: HTMLElement | undefined
// X lays out a batch in stages. A first scroll to zero can be followed by
// several more compensating scrolls as the virtualized rows are measured.
let settleUntil = 0
let settleTimer = 0
function followBatch() {
  settleUntil = performance.now() + 4500
}
function stopFollowing() {
  settleUntil = 0
  clearTimeout(settleTimer)
}
function readOlder() {
  stopFollowing()
  if (!readingOlder) send('reading')
  readingOlder = true
  maskNotices()
}
function prepareJump(y: number) {
  stopNotificationStart()
  alignFirstPost = false
  clearShift()
  held = undefined
  anchoredTop = 0
  stopFollowing()
  selected?.removeAttribute('data-deck-active')
  selected = undefined
  if (y > 0) readOlder()
  else {
    readingOlder = false
    maskNotices()
  }
}
function showTop() {
  if (scrollY > 0) {
    window.scrollTo({ top: 0, behavior: 'instant' })
    scrollbar?.resetAfterRestore()
  }
  const next = readingPosition()
  if (firstAtTop?.link && next.link && firstAtTop.link !== next.link && !selected?.isConnected) followBatch()
  firstAtTop = next
}
function settleTop() {
  if (performance.now() >= settleUntil || !scrollY || refreshOrigin || readingOlder) return
  clearTimeout(settleTimer)
  settleTimer = window.setTimeout(() => {
    if (performance.now() < settleUntil && !refreshOrigin && !readingOlder && timelineAvailable()) showTop()
  }, 120)
}
function timelineScroll(button: HTMLElement | null) {
  if (scrollY <= 5) {
    readingOlder = false
    return scrollY
  }
  if (readingOlder) return scrollY
  if (scrollY === anchoredTop || performance.now() < settleUntil) return 0
  // X may compensate for a late batch of posts long after the input gesture has ended.
  // Track the previous first post even after its virtualized row is replaced.
  if (firstAtTop?.top !== undefined && firstAtTop.url === location.href) {
    const post = postFor(firstAtTop)
    // Compare document coordinates too. X may compensate for more
    // than the new rows' height and put the old post above the viewport.
    if (post) {
      const delta = post.getBoundingClientRect().top - firstAtTop.top
      if (Math.abs(delta) <= 5 || (get('article') !== post && delta + scrollY > 5)) return 0
    }
    // A large batch can unmount the previous first row completely.
    if (!post && firstAtTop.link && get('article time') && !selected?.isConnected) return 0
  }
  // X can anchor the first post in place by scrolling down by the newly inserted row's height.
  // Do not count this offset as scrolling back through the timeline.
  if (button) {
    const cell = button.closest('[data-testid=cellInnerDiv]')
    const row = cell && !cell.querySelector('article') ? cell : button
    const style = getComputedStyle(row)
    const height =
      row.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
    if (scrollY <= Math.ceil(height) + 5) return 0
  }
  firstAtTop = undefined
  return scrollY
}
function timelineAvailable() {
  return (
    config?.mode === 'column' &&
    config.visible &&
    !config.busy &&
    !config.paused &&
    !config.staging &&
    !position &&
    !config.expanded &&
    autoFollows(config) &&
    atBase(location.href, config.url) &&
    !drafting() &&
    last.get('pointed') !== '1' &&
    !scrollbar?.dragging
  )
}
function timelineReady() {
  return scrollY <= 5 && timelineAvailable()
}
function wheelReady() {
  return timelineReady() && document.documentElement.scrollHeight > innerHeight && !!get('article')
}
function scrollFromCover(delta: number) {
  if (config?.mode !== 'column' || config.expanded || position || !Number.isFinite(delta) || !delta) return
  if (refreshOrigin) {
    refreshOrigin.wheel = (refreshOrigin.wheel ?? 0) + delta
    return
  }
  heads?.cancel()
  clearShift()
  if (delta > 0) readOlder()
  window.scrollBy({ top: delta / ((config.prefs.pageZoom ?? 100) / 100), behavior: 'instant' })
  held = readingPosition()
}
// Keep the deck's captured frame in place while X commits its response.
// Virtualized rows can change height and move the scroll origin repeatedly.
let finishVersion = 0
let resumeAfter = 0
function unseenNotice() {
  const notice = newPostsButton()
  return notice && notice !== lastNotice ? notice : undefined
}
function postLinks() {
  const posts = Array.from(
    document.querySelectorAll('article:not([data-deck-filter=hide], [data-deck-filter=hide] *)'),
  )
  return posts.flatMap((post) => {
    const link = post.querySelector('time')?.closest('a')?.href
    return link ? [{ link, y: post.getBoundingClientRect().top + scrollY }] : []
  })
}
// Whether X has put posts above the ones that were mounted before the refresh.
function postsArrived({ known, top = 0, y }: NonNullable<typeof refreshOrigin>) {
  if (unseenNotice()) return true
  const first = postLinks()[0]
  // For a few frames after returning to the top, X can still show the rows
  // that it mounted further down.
  return !!known && !!first && !known.has(first.link) && first.y < top + y + innerHeight
}
function finishRefresh(cancelled: boolean, waitForLayout = true) {
  const saved = refreshOrigin
  if (!saved) return send('incremental', 'done')
  const version = ++finishVersion
  const active = () => refreshOrigin === saved && version === finishVersion
  const start = performance.now()
  let deadline = start + 3000
  let keepAlive = start
  let stableSince = start
  let previous = ''
  const restore = () => {
    if (!atBase(location.href, saved.url)) return
    if (cancelled) {
      restoreScroll(saved, true)
      if (saved.y <= 5) anchoredTop = scrollY
    } else if (scrollY !== 0) window.scrollTo({ top: 0, behavior: 'instant' })
    scrollbar?.resetAfterRestore()
  }
  const done = () => {
    if (!active()) return
    restore()
    refreshOrigin = undefined
    // Give the native view time to receive mouseenter after the shell
    // removes its cover. A timer tick during the handoff must not jump.
    if (cancelled) resumeAfter = performance.now() + 350
    if (!cancelled && atBase(location.href, saved.url)) {
      showTop()
      followBatch()
    }
    if (saved.wheel && atBase(location.href, saved.url)) scrollFromCover(saved.wheel)
    heads?.refresh()
    rememberPost()
    send('incremental', 'done')
  }
  const check = () => {
    if (!active()) return
    const now = performance.now()
    const moved = scrollY !== 0
    restore()
    if (!cancelled && atBase(location.href, saved.url)) {
      if (postsArrived(saved)) changed('auto', 'loading')
      // A batch may arrive as a notice while a Home/wheel update is
      // already covered. Apply it before revealing the corrected frame.
      const notice = unseenNotice()
      if (now < deadline && notice && timelineAvailable()) {
        lastNotice = notice
        notice.click()
        stableSince = now
      }
      const head = headLayout()
      if (head === null) {
        // A sequence of About lookups can outlast the normal refresh watchdog.
        if (now >= keepAlive) {
          send('incremental', 'filtering')
          keepAlive = now + 1000
        }
        deadline = now + 1500
        stableSince = now
        window.setTimeout(check, 180)
        return
      }
      const layout = head + '|' + document.documentElement.scrollHeight
      const unchanged = !moved && layout === previous
      if (!unchanged) stableSince = now
      previous = layout
      const reveal = start + (waitForLayout ? 1450 : 450)
      const remaining = Math.max(reveal, stableSince + 400) - now
      if (now < deadline && remaining > 0) {
        // Once two samples agree under the cover, check again one stability
        // window before reveal and at reveal. Any change restarts the checks.
        const delay = unchanged
          ? now < reveal - 400
            ? reveal - 400 - now
            : remaining
          : Math.min(moved ? 65 : 200, remaining)
        window.setTimeout(check, Math.max(65, delay))
        return
      }
    }
    // Allow the corrected frame to reach the compositor before exposing it.
    afterPaint(() => {
      if (!active()) return
      if (!cancelled && atBase(location.href, saved.url)) {
        const head = headLayout()
        if (
          head === null ||
          (performance.now() < deadline &&
            (scrollY || previous !== head + '|' + document.documentElement.scrollHeight))
        )
          return check()
      }
      done()
    })
  }
  check()
}
function tick() {
  if (!config || config.mode !== 'column' || config.staging || !document.body) return
  const editor = drafting()
  changed('editing', editor ?? '')
  if (
    config.paused ||
    config.initial ||
    refreshOrigin ||
    performance.now() < resumeAfter ||
    config.expanded ||
    position
  )
    return
  const { busy, display, url } = config
  const input = !!editor
  const base = atBase(location.href, url)
  const notifications = base && notificationsPage()
  let scroll = scrollY
  if (notifications && scroll <= 5) {
    // X can scroll an inner list with the document still at the top.
    for (
      let el = firstNotification()?.parentElement;
      el && el !== document.scrollingElement;
      el = el.parentElement
    )
      scroll = Math.max(scroll, el.scrollTop)
  }
  if (!busy && config.visible && !input && notifications && scroll <= 5) {
    const badge = observeUnread()
    // A new badge can precede X's timeline update. Don't mark the new
    // notification as read while the previous first row is still on screen.
    if (!unreadOnRow || unreadOnRow !== firstNotification()) acknowledgeNotifications(badge)
  }
  const pointed = last.get('pointed') === '1'
  const follows = base && autoFollows(config)
  const notice = follows && !readingOlder ? newPostsButton() : null
  if (follows) scroll = timelineScroll(notice)
  const blocked = busy || !config.visible || !!scrollbar?.dragging
  const enabled = display.refreshSeconds > 0 || kindOf(url) === 'notifications'
  const status = reloadStatus(enabled, base, scroll, input, blocked, pointed)
  changed('auto', status)
  if (!follows) {
    firstAtTop = undefined
    stopFollowing()
  }
  const ready = status === 'running'
  if (!notice) lastNotice = undefined
  if (follows && ready) {
    if (scrollY > 5 && performance.now() >= settleUntil) followBatch()
    showTop()
  }
  if (enabled) {
    const pending = notice && notice !== lastNotice
    send('refresh-tick', ready ? (pending ? 'notice' : 'ready') : pending ? 'pending' : 'paused')
  }
}
function homeLink() {
  return location.pathname === '/home'
    ? get('a[data-testid=AppTabBar_Home_Link], nav[data-testid=BottomBar] a[href="/home"]')
    : null
}
function latestTab() {
  if (location.pathname !== '/search') return null
  const tab = get('main [role=tablist] a[role=tab][aria-selected=true][href]')
  return tab instanceof HTMLAnchorElement && atBase(tab.href, location.href) && !tab.closest('article')
    ? tab
    : null
}
function refreshTimeline(retry: boolean) {
  if (!timelineReady()) return send('incremental', 'done')
  const channel = getSelection()?.isCollapsed === false ? 'incremental' : 'incremental-dom'
  if (unseenNotice()) {
    changed('auto', 'loading')
    send(channel, 'notice')
  } else if (homeLink()) send(channel, 'home')
  else if (retry && latestTab()) send(channel, 'tab')
  else send(channel, wheelReady() ? 'capture' : 'short')
}
function activateTimeline(key: string) {
  if (!refreshOrigin || !timelineAvailable()) return finishRefresh(true)
  // Recheck after capture. X can remove or replace the control in the meantime.
  const button = key === 'activate-home' ? homeLink() : key === 'activate-tab' ? latestTab() : newPostsButton()
  if (!button) return finishRefresh(false, false)
  if (key === 'activate-notice') lastNotice = button
  button.click()
}
function navigate(step: number) {
  heads?.cancel()
  stopFollowing()
  const posts = [...document.querySelectorAll<HTMLElement>('article[data-testid=tweet]')].filter(
    (el) => !el.closest('[data-deck-filter]'),
  )
  const pos = selected ? posts.indexOf(selected) : -1
  const target =
    pos < 0
      ? posts.find((p) => p.getBoundingClientRect().bottom > 40)
      : posts[Math.max(0, Math.min(posts.length - 1, pos + step))]
  if (!target) return
  selected?.removeAttribute('data-deck-active')
  selected = target
  target.setAttribute('data-deck-active', '')
  target.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}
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
function menuTarget(target: Element): PostMenuTarget | undefined {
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
function postMenu(e: MouseEvent) {
  if (!e.isTrusted || !(e.target instanceof Element) || !config || !['column', 'search'].includes(config.mode))
    return
  const target = menuTarget(e.target)
  if (!target) return
  e.preventDefault()
  e.stopImmediatePropagation()
  host.send('post-menu', target)
}
// Cover the timeline if asked to, then tell the host that it can start the action.
function checkRefresh(wheel: boolean, makeCover?: () => HTMLElement | undefined) {
  if (!(wheel ? wheelReady() : timelineReady()) || readingOlder) return send('incremental', 'done')
  if (makeCover) {
    cover = makeCover()
    if (!cover) return send('incremental', 'image')
    localCovers.add(cover)
  }
  stopFollowing()
  refreshOrigin = readingPosition()
  heads?.refresh()
  const saved = refreshOrigin
  saved.known = new Set(postLinks().map((post) => post.link))
  // A timer tick can report its own status while the cover is being made.
  if (unseenNotice()) changed('auto', 'loading')
  if (cover)
    afterPaint(() => {
      if (refreshOrigin === saved) send('incremental', 'ready')
    })
  else send('incremental', 'ready')
}
async function coverWithCapture(wheel: boolean, jpeg: string) {
  const version = ++captureVersion
  try {
    const show = await decodeCover(jpeg)
    if (version === captureVersion) checkRefresh(wheel, show)
  } catch {
    if (version === captureVersion) send('incremental', 'done')
  }
}
function action(key: string) {
  if (key === 'refresh-pulse' || key === 'refresh-watchdog') {
    // The host inspects native exposure. An otherwise throttled guest runs
    // its regular timer logic, with the same editing, hover and rate guards.
    if (config?.visible && (key === 'refresh-watchdog' || document.visibilityState === 'hidden')) tick()
    return true
  }
  if (key.startsWith('still-wheel:')) {
    scrollFromCover(Number(key.slice('still-wheel:'.length)))
    return true
  }
  if (key === 'refresh-timeline' || key === 'retry-timeline') {
    refreshTimeline(key === 'retry-timeline')
    return true
  }
  if (key === 'refresh-uncover') {
    captureVersion++
    cover?.remove()
    cover = undefined
    refreshOrigin = undefined
    return true
  }
  if (['refresh-check', 'wheel-check', 'dom-refresh-check', 'dom-wheel-check'].includes(key)) {
    checkRefresh(key.endsWith('wheel-check'), key.startsWith('dom-') ? timelineCover : undefined)
    return true
  }
  const capture = key.match(/^image-(refresh|wheel)-check:/)
  if (capture) {
    void coverWithCapture(capture[1] === 'wheel', key.slice(capture[0].length))
    return true
  }
  if (key === 'activate-home' || key === 'activate-tab' || key === 'activate-notice') {
    activateTimeline(key)
    return true
  }
  if (key === 'refresh-settle' || key === 'refresh-quiet' || key === 'refresh-cancel') {
    captureVersion++
    finishRefresh(key === 'refresh-cancel', key !== 'refresh-quiet')
    return true
  }
  if (config?.mode === 'login' && key === 'list-auth-options') {
    schedule()
    return true
  }
  if (config?.mode === 'login' && key.startsWith('auth:')) {
    const option = loginChoices().get(key.slice(5))
    if (option instanceof HTMLInputElement || option instanceof HTMLIFrameElement) option.focus()
    else option?.click()
    schedule()
    return true
  }
  if (key === 'header-enter' || key === 'header-leave') {
    overHeader = key === 'header-enter'
    pointerChanged()
    return true
  }
  if (key === 'menu-open' || key === 'menu-close') {
    menuOpen = key === 'menu-open'
    pointerChanged()
    return true
  }
  if (key === 'submit' && config?.mode === 'compose') {
    get(
      '[data-testid=tweetButton]:not([aria-disabled=true]),[data-testid=tweetButtonInline]:not([aria-disabled=true])',
    )?.click()
    return true
  }
  if (key === 'escape' && closeMedia()) return true
  if (config?.mode !== 'column') return false
  if (['top', 'bottom', 'next', 'previous'].includes(key)) stopNotificationStart()
  if (key === 'top' || key === 'newerHead' || key === 'olderHead') {
    if (position || config.expanded) return true
    if (key === 'top' && (!heads || !atBase(location.href, config.url))) {
      prepareJump(0)
      window.scrollTo({ top: 0, behavior: 'instant' })
      rememberPost()
    } else heads?.jump(key)
  } else if (key === 'bottom') {
    heads?.cancel()
    readOlder()
    selected?.removeAttribute('data-deck-active')
    selected = undefined
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' })
  } else if (key === 'next' || key === 'previous') navigate(key === 'next' ? 1 : -1)
  else if (['like', 'repost', 'bookmark'].includes(key)) {
    if (!selected?.isConnected) navigate(1)
    const query =
      key === 'repost' ? 'retweet unretweet' : key === 'bookmark' ? 'bookmark removeBookmark' : 'like unlike'
    if (selected)
      get(
        query
          .split(' ')
          .map((id) => '[data-testid=' + id + ']')
          .join(','),
        selected,
      )?.click()
  } else return false
  return true
}
function start() {
  new MutationObserver((mutations) => {
    // Inserting or removing our own cover doesn't change the timeline. Always
    // process a mixed batch so a concurrent post or notice cannot be missed.
    if (
      mutations.every(
        (m) =>
          m.type === 'childList' &&
          m.addedNodes.length + m.removedNodes.length === 1 &&
          localCovers.has(m.addedNodes[0] ?? m.removedNodes[0]),
      )
    )
      return
    maskNotices(mutations)
    schedule()
    if (
      judge ||
      config?.display.images?.shrink ||
      config?.display.showReposts === false ||
      config?.prefs.hideAds ||
      config?.display.filter ||
      (config?.prefs.widePostText && mutations.some((m) => m.type === 'childList'))
    )
      scheduleTextLayout()
    keepPostInPlace()
  }).observe(document.documentElement, {
    childList: true,
    characterData: true,
    attributeFilter: ['aria-label', 'aria-selected', 'data-testid', 'lang', 'href', 'alt'],
    subtree: true,
  })
  applyDisplay()
  scan()
  window.addEventListener('resize', scheduleTextLayout)
  document.addEventListener('scrollend', scheduleTextLayout)
  const reflow = new ResizeObserver(keepPostInPlace)
  reflow.observe(document.body)
  document.addEventListener(
    'load',
    (event) => {
      keepPostInPlace()
      if (event.target instanceof HTMLImageElement && event.target.closest(accountSwitcher)) schedule()
    },
    true,
  )
  document.addEventListener('focusin', () => {
    if (config?.mode === 'column' && !config.staging && editing()) changed('editing', 'draft')
  })
  if (sharedRenderer) {
    // Lite tiles share a renderer. Start their one-second checks together
    // so simultaneous notices can use the same frame and timer wakeups.
    window.setTimeout(
      () => {
        setInterval(tick, 1000)
        tick()
      },
      1000 - (Date.now() % 1000),
    )
  } else setInterval(tick, 1000)
  window.addEventListener(
    'scroll',
    () => {
      undoRepeatedShift()
      // A late image resize can move the page before ResizeObserver runs.
      // Compare with the last post the reader saw before replacing its anchor.
      if (readingOlder && held) keepPostInPlace()
      pendingWheel = 0
      if (scrollY !== anchoredTop) anchoredTop = 0
      rememberPost()
      if (scrollY <= 5) {
        if (readingOlder) {
          readingOlder = false
          maskNotices()
        }
      } else settleTop()
    },
    { passive: true },
  )
  function readerInput() {
    heads?.cancel()
    alignFirstPost = false
    stopNotificationStart()
    clearShift()
  }
  for (const type of ['pointerdown', 'touchmove', 'keydown', 'wheel'])
    window.addEventListener(type, readerInput, { capture: true, passive: true })
  window.addEventListener('touchmove', readOlder, { passive: true })
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.isTrusted && event.button === 0 && config?.mode === 'column') send('focus')
      stopFollowing()
      if (event.target instanceof Element && event.target.closest('.deck-scroll-y')) readOlder()
    },
    true,
  )
  document.documentElement.addEventListener('mouseenter', (event) => {
    hovering = true
    overHeader = false
    pointerChanged()
    rememberPost(document.elementFromPoint(event.clientX, event.clientY) || undefined)
  })
  document.documentElement.addEventListener('mouseleave', () => {
    clearShift()
    hovering = false
    pointerChanged()
  })
}
export function startGuest(bridge: GuestHost, options?: { sharedRenderer?: boolean }) {
  host = bridge
  sharedRenderer = options?.sharedRenderer ?? false
  let numberBadge: HTMLSpanElement | undefined
  host.on('tile-number', (number?: number) => {
    numberBadge?.remove()
    if (!number) return
    numberBadge = document.createElement('span')
    numberBadge.className = 'deck-tile-number'
    numberBadge.textContent = String(number)
    numberBadge.style.cssText = `position:fixed;top:7px;right:9px;z-index:2147483647;pointer-events:none;
      user-select:none;box-sizing:border-box;min-width:26px;padding:0 6px;border-radius:7px;
      text-align:center;font:700 14px/26px system-ui;color:#06243a;background:#38bcff;
      box-shadow:0 0 0 1px #06243a55,0 2px 6px #0003;zoom:${100 / (config?.prefs.pageZoom ?? 100)}`
    document.documentElement.append(numberBadge)
  })
  host.on('heads', (items: Head[]) => {
    if (heads) heads.restore(items)
    else savedHeads = items
  })
  host.on('profile-preview', (name, data) => preview?.fill(name, data))
  host.on('author-regions', (results: Record<string, string>) => {
    receiveRegions(results)
    scheduleTextLayout()
    if (config?.initial || config?.staging) schedule()
  })
  host.on('config', (c: Config) => {
    if (!c.lookupRegions) last.delete('region-requests')
    judge = c.mode === 'column' ? judgeWords(c.prefs, c.display.wordIds) : undefined
    if (!config) alignFirstPost = c.mode === 'column' && !c.staging && filtersPosts(c.display, c.prefs.hideAds)
    if (!atBase(location.href, c.url) || !filtersPosts(c.display, c.prefs.hideAds)) alignFirstPost = false
    const wasExpanded = config?.expanded
    if (config && config.display.homeTab !== c.display.homeTab) heads?.restore([])
    if (!config && c.mode === 'column' && notificationsPage() && kindOf(location.href) === kindOf(c.url)) {
      notificationStart = location.pathname
      window.addEventListener('scroll', alignNotifications, { capture: true, passive: true })
    }
    if (c.expanded || c.paused || !c.visible) stopFollowing()
    // The shell can be reloaded while paused. Re-send Home's status on resume.
    if (c.paused) last.delete('auto')
    if (config?.paused && !c.paused) last.delete('editing')
    if (c.paused && !c.visible) {
      releaseCoverStyles()
      clearTimeout(leaveTimer)
      held = undefined
      last.delete('listName')
      if (last.get('pointed') === '1') changed('pointed', '0')
      hovering = overHeader = menuOpen = false
    }
    if (!c.watchNotifications) {
      lastUnread = undefined
      unreadOnRow = null
    }
    if (c.expanded && !wasExpanded && !position)
      position = clicked && Date.now() - clicked.time < 2000 ? clicked : readingPosition()
    config = c
    // The guest's next timer can be throttled past the freeze deadline once
    // it goes off-screen. Report even a newly inserted, unfocused draft now.
    if (c.mode === 'column' && !c.staging && !c.visible && document.body) changed('editing', drafting() ?? '')
    applyDisplay()
    alignNotifications()
    if (wasExpanded && !c.expanded) {
      closeMedia()
      restorePosition()
    }
    schedule()
  })
  host.on('command', (key: string) => action(key))
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
  if (document.readyState === 'complete') schedule()
  else window.addEventListener('load', schedule, { once: true })
  window.addEventListener('contextmenu', postMenu, true)
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted) return
      const editingText = editing()
      const key = keyAction(e, editingText, config?.prefs.shortcuts)
      if (!key && !editingText && browserCommand(e)) e.preventDefault()
      if (key === 'escape' && preview?.close()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        key !== 'olderHead' &&
        ['ArrowDown', 'PageDown', 'End', ' '].includes(e.key) &&
        !editingText
      )
        readOlder()
      if (!key || (key === 'submit' && config?.mode !== 'compose')) return
      if (key === 'escape' && document.fullscreenElement) return
      if (key === 'escape' && config?.mode === 'column' && get('[role=dialog]') && !get('#deck-media')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      // A wheel gesture can activate a different column without moving
      // Chromium's keyboard focus. The shell knows the active column.
      if (config?.mode === 'column' && ['top', 'newerHead', 'olderHead'].includes(key)) send('key', key)
      else if (!action(key)) send('key', key)
    },
    true,
  )
  window.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || !(e.target instanceof Element)) return
      if (config?.snoozedTopics?.length) {
        const dialog = e.target.closest('[role=dialog]')
        if (dialog && /スヌーズするトピック|snooze topics|topics to snooze/i.test(dialog.textContent ?? ''))
          send('snooze-change')
      }
      if (config?.mode === 'column' && !position && e.target.closest('article')) {
        rememberPost(e.target)
        if (config.prefs.mediaViewer) clicked = readingPosition(e.target)
      }
    },
    true,
  )
  window.addEventListener(
    'wheel',
    (e) => {
      // These two inputs must not select a different column or mark it as being read.
      if (refreshOrigin) {
        if (cover && hovering && !e.ctrlKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
          e.preventDefault()
          scrollFromCover(e.deltaY)
        }
        return
      }
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      if (!e.ctrlKey && config?.mode === 'column' && !position && (e.shiftKey || horizontal)) {
        e.preventDefault()
        const delta = horizontal ? e.deltaX : e.deltaY
        const strip = e.target instanceof Element && e.target.closest<HTMLElement>('[data-deck-shrink^=strip]')
        if (strip && strip.scrollWidth > strip.clientWidth) {
          // Keep the gesture in the album, including at either end of the row.
          const unit =
            e.deltaMode === WheelEvent.DOM_DELTA_LINE
              ? 16
              : e.deltaMode === WheelEvent.DOM_DELTA_PAGE
                ? strip.clientWidth
                : 1
          strip.scrollLeft += delta * unit
        } else send('wheel', String(delta))
        return
      }
      if (e.deltaY > 0 && !e.shiftKey && !e.ctrlKey && !position) readOlder()
      if (held && e.deltaY && !e.ctrlKey && !position && e.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
        pendingWheel += e.deltaY
        if (!wheelFrame)
          wheelFrame = requestAnimationFrame(() => {
            pendingWheel = 0
            wheelFrame = 0
          })
      }
      if (
        e.isTrusted &&
        e.deltaY &&
        !e.ctrlKey &&
        !position &&
        config?.mode === 'column' &&
        config.prefs.activateOnScroll &&
        config.visible &&
        !config.staging &&
        !config.expanded
      ) {
        send('wheel-focus')
      }
    },
    { passive: false, capture: true },
  )
  window.addEventListener('dragover', (e) => {
    if (config?.mode === 'column') e.preventDefault()
  })
  window.addEventListener(
    'drop',
    async (e) => {
      if (!e.isTrusted || config?.mode !== 'column' || !e.dataTransfer) return
      const files = Array.from(e.dataTransfer.files).filter((f) => /\.url$/i.test(f.name) && f.size < 65536)
      const url = shortcut(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'))
      if (!files.length && !url) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (url && !files.length) send('drop', url)
      for (const f of files) {
        const u = shortcut(await f.text())
        if (u) send('drop', u)
      }
    },
    true,
  )
}
