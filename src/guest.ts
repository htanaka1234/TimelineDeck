// Runs in the isolated preload world. No bridge or Node API is exposed to X.
import { ipcRenderer as ipc } from 'electron'
import {
  atBase,
  followsTimeline,
  hasPageHeader,
  isHandle,
  keyAction,
  kindOf,
  listId,
  postUrl,
  priorQuery,
  queryUrl,
  reloadStatus,
  selectedPostText,
  shortcut,
  webUrl,
  xUrl,
  type Mount,
  type Preferences,
  type PostMenuTarget,
} from './model'
import { scanMedia, closeMedia } from './media'
import { overlayScrollbar } from './scrollbar'

type Config = Omit<Mount, 'box'> & {
  prefs: Preferences
  busy: boolean
  paused: boolean
  staging: boolean
  visible: boolean
  en: boolean
}
let config: Config | undefined
const send = (type: string, value = '') => ipc.send('guest', type, value)
const last = new Map<string, string>()
function changed(type: string, value: string) {
  if (last.get(type) !== value) {
    last.set(type, value)
    send(type, value)
  }
}
let hovering = false,
  overHeader = false,
  leaveTimer = 0,
  selected: HTMLElement | undefined
function pointerChanged() {
  // The column header and the X page belong to separate native views.
  // Crossing their boundary must not briefly release a pending refresh.
  clearTimeout(leaveTimer)
  if (hovering || overHeader) {
    changed('pointed', '1')
    if (!held) rememberPost()
  } else
    leaveTimer = window.setTimeout(() => {
      held = undefined
      changed('pointed', '0')
    }, 120)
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
let wheelOrigin: typeof position
let anchoredTop = 0
// X can finish an earlier request after the pointer enters. Anchor the
// visible post, not the page's scroll offset, across insertions and reflow.
function rememberPost(target?: Element) {
  if ((!hovering && !overHeader) || position || wheelOrigin || config?.mode !== 'column' || config.expanded) return
  held = readingPosition(target)
}
function postFor(saved: NonNullable<typeof held>) {
  const link = (el: Element) => el.querySelector('time')?.closest('a')?.href
  if (saved.article?.isConnected && (!saved.link || link(saved.article) === saved.link)) return saved.article
  if (saved.link) return Array.from(document.querySelectorAll('article')).find((el) => link(el) === saved.link)
}
function keepPostInPlace() {
  if (wheelOrigin || position || config?.expanded || (!hovering && !overHeader)) return
  if (held?.top === undefined || held.url !== location.href) return rememberPost()
  const el = postFor(held)
  if (!el) return
  const delta = el.getBoundingClientRect().top - held.top
  // A change in scrollY alone is intentional scrolling. Do not undo it.
  if (Math.abs(delta + scrollY - held.y) < 1) return
  if (Math.abs(delta) >= 1) window.scrollTo({ top: scrollY + delta, behavior: 'instant' })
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
const drafting = () =>
  editing() ||
  !!get('[aria-modal="true"],[role="dialog"]') ||
  !!get('[data-testid^="tweetTextarea_"][contenteditable="true"]')?.innerText.trim()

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
  const root = get('[data-testid=primaryColumn]') || get('main')
  const headings =
    root?.querySelectorAll(
      ':is([data-testid=listName i], h2, [role=heading][aria-level="2"]):not(article *, [role=dialog] *, [data-testid=sidebarColumn] *)',
    ) || []
  const region = root?.querySelector(
    '[aria-label^="Timeline:" i], [aria-label^="タイムライン:"], [aria-label^="タイムライン："]',
  )
  const label = region?.getAttribute('aria-label')?.match(/^(?:Timeline|タイムライン)\s*[:：]\s*(.+)/i)?.[1]
  const title = document.title.replace(/^\(\d+\)\s*/, '').replace(/\s+[/|]\s+(?:X|Twitter)$/i, '')
  const candidates = [...headings].map((h) => {
    if (!h.querySelector('img[alt]')) return h.textContent
    const copy = h.cloneNode(true) as Element
    for (const img of copy.querySelectorAll<HTMLImageElement>('img[alt]')) img.replaceWith(img.alt)
    return copy.textContent
  })
  for (const text of [...candidates, label, title]) {
    const name = text?.replace(/\s+/g, ' ').trim()
    if (
      name &&
      !/^(?:X|Twitter|Lists?|リスト|ホーム|Home|Timeline|タイムライン|Loading…|読み込み中…|通知|Notifications)$/i.test(
        name,
      )
    )
      return name.slice(0, 160)
  }
  return ''
}

let activeList: string | undefined
let scrollbar: ReturnType<typeof overlayScrollbar> | undefined

function applyDisplay() {
  if (!config || !document.head) return
  const { display, mode, prefs } = config
  const column = mode === 'column'
  if (column && !scrollbar && document.body && document.scrollingElement instanceof HTMLElement)
    scrollbar = overlayScrollbar(document.scrollingElement)
  const kind = kindOf(location.href)
  if (kind !== 'home' || display.header) {
    for (const el of document.querySelectorAll(homeHeader)) el.removeAttribute('data-deck-home-header')
  } else if (column) markHomeHeader()
  // Remove only our own hiding rules when a switch is on. X owns its responsive layout.
  const css = [
    '[data-deck-active]{outline:2px solid #1d9bf0!important;outline-offset:-2px}',
    column
      ? 'html{scrollbar-width:none!important;scrollbar-gutter:auto!important} [data-testid=primaryColumn]{border-inline-width:0!important}'
      : 'html{scrollbar-width:thin}',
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
    !prefs.prior ? '.deck-prior{display:none}' : '',
    !prefs.mediaViewer ? '.deck-enlarge{display:none!important}' : '',
  ].join('\n')
  if (!sheet?.isConnected) {
    sheet = document.createElement('style')
    document.head.append(sheet)
  }
  if (sheet.textContent !== css) sheet.textContent = css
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

function scan() {
  scheduled = false
  if (!config || !document.body) return
  const { mode, prefs, en } = config
  if (config.staging) {
    // The load event can precede the first timeline response on X.
    if (document.readyState !== 'complete' || last.has('rendered')) return
    const root = get('[data-testid=primaryColumn]') || get('main') || document.body
    const timeline = location.pathname === '/home' || !!listId(location.href) || location.pathname === '/search'
    const result = get(
      'article, [data-testid=emptyState], [data-testid=empty_state_header_text], [data-testid=UserCell], [data-testid=ListCell]',
      root,
    )
    if (!result && (timeline || !root.textContent?.trim() || get('[role=progressbar], [aria-busy=true]', root)))
      return
    applyDisplay()
    last.set('rendered', 'pending')
    // A completely hidden native view can have its animation frames suspended.
    const ready = () => changed('rendered', '1')
    const fallback = window.setTimeout(ready, 500)
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(fallback)
        ready()
      }),
    )
    return
  }
  const handle =
    get('a[data-testid=AppTabBar_Profile_Link]')?.getAttribute('href')?.split('/')[1] ||
    get('[data-testid=SideNav_AccountSwitcher_Button]')?.innerText.match(/@(\w+)/)?.[1]
  if (handle && isHandle(handle)) changed('identity', handle)
  if (mode === 'login') {
    const methods = loginChoices()
    const keyPrompt = [...document.querySelectorAll('h1,h2,[role=heading]')].some((el) =>
      /セキュリティキー|パスキー|security key|passkey/i.test(el.textContent || ''),
    )
    const prompt = keyPrompt || ['app', 'sms', 'backup'].filter((id) => methods.has(id)).length >= 2
    changed('auth-options', (prompt ? 'prompt,' : '') + [...methods.keys()].join(','))
  }
  if (mode !== 'column') return
  if (!config.display.header && kindOf(location.href) === 'home') markHomeHeader()
  const currentList = listId(location.href)
  if (activeList !== currentList) {
    activeList = currentList
    last.delete('listName')
  }
  if (currentList) {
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
      button.textContent = '↶'
      button.title = en ? 'Find preceding posts and reposts' : '直前のポスト・リポストを検索'
      button.onclick = (e) => {
        e.stopPropagation()
        e.preventDefault()
        if (e.isTrusted) send('prior', queryUrl(priorQuery(name, time), true))
      }
      anchor.after(button)
    }
  if (prefs.mediaViewer) scanMedia(en, prefs.download, expandMedia)
}
function schedule() {
  if (!scheduled) {
    scheduled = true
    setTimeout(scan, 180)
  }
}
const noticeText =
  /^(?:(?:[\d,]+\+?件の(?:新しい|新着)?|新しい|新着)ポストを表示(?:する)?|[\d,]+件のポスト|Show(?:[\d,]+\+?)?(?:new)?posts?)$/i
function newPostsButton() {
  for (const button of document.querySelectorAll<HTMLElement>('main [role=button],main button')) {
    // X keeps a transparent "show posts" button mounted even when there
    // are no updates. The default checkVisibility() still accepts it.
    if (
      button.closest('article,[role=dialog],[aria-hidden=true],[aria-disabled=true],:disabled') ||
      !button.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      continue
    if (
      [button.textContent, button.getAttribute('aria-label')].some(
        (text) => text && noticeText.test(text.normalize('NFKC').replace(/[\s\u200e\u200f]/g, '')),
      )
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
  if (performance.now() >= settleUntil || !scrollY || wheelOrigin || readingOlder) return
  clearTimeout(settleTimer)
  settleTimer = window.setTimeout(() => {
    if (performance.now() < settleUntil && !wheelOrigin && !readingOlder && timelineAvailable()) showTop()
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
    // Partial compensation leaves the previous post *below* its old
    // screen position. A simple scroll down would move it above that point.
    if (post) {
      const delta = post.getBoundingClientRect().top - firstAtTop.top
      if (Math.abs(delta) <= 5 || (delta > 5 && get('article') !== post)) return 0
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
    followsTimeline(config.url, config.display.minutes, config.prefs.auto) &&
    atBase(location.href, config.url) &&
    !drafting() &&
    last.get('pointed') !== '1' &&
    !scrollbar?.dragging &&
    !window.getSelection()?.toString()
  )
}
function timelineReady() {
  return scrollY <= 5 && timelineAvailable()
}
function wheelReady() {
  return timelineReady() && document.documentElement.scrollHeight > innerHeight && !!get('article')
}
function finishWheel(cancelled: boolean) {
  const saved = wheelOrigin
  if (!saved) return send('incremental', 'done')
  const restore = () => {
    if (!atBase(location.href, saved.url)) return
    // On interruption pin the old post. At an unattended top, allow new posts to appear.
    restoreScroll(saved, cancelled)
    scrollbar?.resetAfterRestore()
  }
  restore()
  const done = () => {
    if (wheelOrigin !== saved) return
    restore()
    wheelOrigin = undefined
    if (!cancelled && atBase(location.href, saved.url)) showTop()
    rememberPost()
    send('incremental', 'done')
  }
  const timeout = window.setTimeout(done, 300)
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      clearTimeout(timeout)
      done()
    }),
  )
}
function tick() {
  if (
    !config ||
    config.mode !== 'column' ||
    config.paused ||
    config.staging ||
    wheelOrigin ||
    config.expanded ||
    position ||
    !document.body
  )
    return
  const { prefs, busy, display, url } = config
  const input = drafting()
  changed('editing', input ? '1' : '0')
  const base = atBase(location.href, url)
  const home = new URL(url).pathname === '/home'
  const pointed = last.get('pointed') === '1'
  const follows = base && followsTimeline(url, display.minutes, prefs.auto)
  const notice = follows && !readingOlder ? newPostsButton() : null
  const scroll = follows ? timelineScroll(notice) : scrollY
  const blocked = busy || !config.visible || !!scrollbar?.dragging || !!window.getSelection()?.toString()
  const status = reloadStatus(prefs.auto, home && base, scroll, input, blocked, pointed)
  if (home) changed('auto', status)
  if (!follows) {
    firstAtTop = undefined
    stopFollowing()
  }
  const scheduled = (home && prefs.auto) || display.minutes > 0
  const ready = base && !pointed && !input && !blocked && (!follows || scroll <= 5)
  if (!notice) lastNotice = undefined
  if (follows && ready) {
    if (scrollY > 5 && performance.now() >= settleUntil) followBatch()
    showTop()
  }
  if (scheduled) send('refresh-tick', !ready ? 'paused' : notice && notice !== lastNotice ? 'notice' : 'ready')
}
function refreshTimeline(retry: boolean) {
  if (!timelineReady()) return
  const notice = newPostsButton()
  if (notice && notice !== lastNotice) {
    lastNotice = notice
    followBatch()
    notice.click()
    return
  }
  const link =
    location.pathname === '/home' &&
    get('a[data-testid=AppTabBar_Home_Link], nav[data-testid=BottomBar] a[href="/home"]')
  if (link) {
    send('incremental', 'home')
    link.click()
    return
  }
  // A short result cannot trigger a scroll. On an unresponsive long
  // search, also try X's selected Latest tab on the next scheduled turn.
  const scrollable = wheelReady()
  if (retry && location.pathname === '/search') {
    const tab = get('main [role=tablist] a[role=tab][aria-selected=true][href]')
    if (tab instanceof HTMLAnchorElement && atBase(tab.href, location.href) && !tab.closest('article')) {
      send('incremental', 'tab')
      tab.click()
      return
    }
  }
  send('incremental', scrollable ? 'capture' : 'short')
}
function navigate(step: number) {
  stopFollowing()
  const posts = [...document.querySelectorAll<HTMLElement>('article[data-testid=tweet]')]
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
function menuTarget(target: Element): PostMenuTarget | undefined {
  if (
    target.closest(
      'input, textarea, [contenteditable=true], [role=textbox], video, [data-testid=videoPlayer], [data-testid=videoComponent], .deck-enlarge, .deck-prior',
    )
  )
    return
  const post = target.closest('article[data-testid=tweet]')
  const selected = window.getSelection()?.containsNode(target, true) ? selectedPostText(post ?? target) : ''
  if (selected) return { text: selected }

  const anchor = target.closest<HTMLAnchorElement>('a[href]')
  const stamp = post?.querySelector('time')?.closest('a')
  const permalink = stamp && stamp.closest('article') === post ? postUrl(stamp.href) : ''
  const photo = target.closest('[data-testid=tweetPhoto], [role=img]')
  const image = target instanceof HTMLImageElement ? target : photo?.querySelector('img')
  // X overlays the actual photo with a positioned element. Inline emoji are text.
  const emoji =
    image?.closest('[data-testid=tweetText]') && image.alt && !image.closest('[data-testid=tweetPhoto]')
  if (anchor || (image && !emoji)) {
    const src = image && !emoji ? image.currentSrc || image.src : ''
    const link = webUrl(anchor?.href || '')?.href
    if (permalink && anchor === stamp && !src) return { post: permalink }
    const imageUrl = webUrl(src)?.href
    if (link || imageUrl) return { link, image: imageUrl }
    return
  }
  if (!post || target.closest('button,[role=button],[role=menuitem]')) return
  const body = get('[data-testid=tweetText]', post)?.cloneNode(true) as HTMLElement | undefined
  for (const img of body?.querySelectorAll('img') || []) img.replaceWith(img.alt)
  for (const br of body?.querySelectorAll('br') || []) br.replaceWith('\n')
  const text = body?.textContent?.trim()
  if (text || permalink) return { text, post: permalink }
}
function postMenu(e: MouseEvent) {
  if (!e.isTrusted || !(e.target instanceof Element) || !config || !['column', 'search'].includes(config.mode))
    return
  const target = menuTarget(e.target)
  if (!target) return
  e.preventDefault()
  e.stopImmediatePropagation()
  ipc.send('guest', 'post-menu', target)
}
function action(key: string) {
  if (key === 'refresh-timeline' || key === 'retry-timeline') {
    refreshTimeline(key === 'retry-timeline')
    return true
  }
  if (key === 'wheel-check') {
    if (wheelReady()) {
      stopFollowing()
      wheelOrigin = readingPosition()
      send('incremental', 'ready')
    } else send('incremental', 'done')
    return true
  }
  if (key === 'wheel-finish' || key === 'wheel-cancel') {
    finishWheel(key === 'wheel-cancel')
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
  if (key === 'submit' && config?.mode === 'compose') {
    get(
      '[data-testid=tweetButton]:not([aria-disabled=true]),[data-testid=tweetButtonInline]:not([aria-disabled=true])',
    )?.click()
    return true
  }
  if (key === 'escape' && closeMedia()) return true
  if (config?.mode !== 'column') return false
  if (key === 'top' || key === 'bottom') {
    if (key === 'bottom') readOlder()
    else stopFollowing()
    selected?.removeAttribute('data-deck-active')
    selected = undefined
    window.scrollTo({ top: key === 'top' ? 0 : document.documentElement.scrollHeight, behavior: 'smooth' })
  } else if (key === 'next' || key === 'previous') navigate(key === 'next' ? 1 : -1)
  else if (['find', 'like', 'repost', 'bookmark'].includes(key)) {
    if (!selected?.isConnected && key === 'find') {
      send('key', 'search')
      return true
    }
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
  new MutationObserver(() => {
    schedule()
    keepPostInPlace()
  }).observe(document.documentElement, {
    childList: true,
    characterData: true,
    subtree: true,
  })
  applyDisplay()
  scan()
  const reflow = new ResizeObserver(keepPostInPlace)
  reflow.observe(document.body)
  document.addEventListener('load', keepPostInPlace, true)
  setInterval(tick, 1000)
  window.addEventListener(
    'scroll',
    () => {
      if (scrollY !== anchoredTop) anchoredTop = 0
      rememberPost()
      if (scrollY <= 5) readingOlder = false
      else settleTop()
    },
    { passive: true },
  )
  window.addEventListener('touchmove', readOlder, { passive: true })
  window.addEventListener(
    'pointerdown',
    (event) => {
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
    hovering = false
    pointerChanged()
  })
}
if (process.isMainFrame && ['https://x.com', 'https://twitter.com'].includes(location.origin)) {
  ipc.on('config', (_, c: Config) => {
    const wasExpanded = config?.expanded
    if (c.expanded || c.paused || !c.visible) stopFollowing()
    if (c.expanded && !wasExpanded && !position)
      position = clicked && Date.now() - clicked.time < 2000 ? clicked : readingPosition()
    config = c
    applyDisplay()
    if (wasExpanded && !c.expanded) {
      closeMedia()
      restorePosition()
    }
    schedule()
  })
  ipc.on('command', (_, key: string) => action(key))
  window.addEventListener('DOMContentLoaded', start, { once: true })
  window.addEventListener('load', schedule, { once: true })
  window.addEventListener('contextmenu', postMenu, true)
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted) return
      if (['ArrowDown', 'PageDown', 'End', ' '].includes(e.key) && !editing()) readOlder()
      const key = keyAction(e, editing())
      if (!key || (key === 'submit' && config?.mode !== 'compose')) return
      if (key === 'escape' && document.fullscreenElement) return
      if (key === 'escape' && config?.mode === 'column' && get('[role=dialog]') && !get('#deck-media')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (!action(key)) send('key', key)
    },
    true,
  )
  window.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || !(e.target instanceof Element)) return
      if (config?.mode === 'column' && !position && config.prefs.mediaViewer && e.target.closest('article'))
        clicked = readingPosition(e.target)
      const a = e.target.closest('a')
      if (config?.prefs.outsideTime && a?.querySelector('time') && xUrl(a.href)) {
        e.preventDefault()
        e.stopImmediatePropagation()
        send('external', xUrl(a.href))
      }
    },
    true,
  )
  let lastWheel = 0
  window.addEventListener(
    'wheel',
    (e) => {
      // These two inputs must not select a different column or mark it as being read.
      if (wheelOrigin) return
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      if (!e.ctrlKey && config?.mode === 'column' && !position && (e.shiftKey || horizontal)) {
        e.preventDefault()
        send('wheel', String(horizontal ? e.deltaX : e.deltaY))
        return
      }
      if (e.deltaY > 0 && !e.shiftKey && !e.ctrlKey && !position) readOlder()
      if (Date.now() - lastWheel > 200) {
        send('focus')
        lastWheel = Date.now()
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
