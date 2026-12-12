// Runs in the isolated preload world. No bridge or Node API is exposed to X.
import { ipcRenderer as ipc } from 'electron'
import {
  atBase,
  hasPageHeader,
  isHandle,
  keyAction,
  kindOf,
  priorQuery,
  queryUrl,
  reloadStatus,
  shortcut,
  xUrl,
  type Mount,
  type Preferences,
} from './model'
import { scanMedia, closeMedia } from './media'

type Config = Omit<Mount, 'box'> & { prefs: Preferences; busy: boolean; en: boolean }
let config: Config | undefined
const send = (type: string, value = '') => ipc.send('guest', type, value)
const last = new Map<string, string>()
function changed(type: string, value: string) {
  if (last.get(type) !== value) {
    last.set(type, value)
    send(type, value)
  }
}
let hard = 0,
  next = 0,
  hovering = false,
  selected: HTMLElement | undefined
let sheet: HTMLStyleElement
let scheduled = false
const get = (selector: string, node: ParentNode = document) => node.querySelector<HTMLElement>(selector)
const editing = () => !!get('textarea:focus,input:focus,[contenteditable="true"]:focus,[role="textbox"]:focus')
const drafting = () =>
  editing() ||
  !!get('[aria-modal="true"],[role="dialog"]') ||
  !!get('[data-testid^="tweetTextarea_"][contenteditable="true"]')?.innerText.trim()

function applyDisplay() {
  if (!config || !document.head) return
  const { display, mode, prefs } = config
  const column = mode === 'column'
  const kind = kindOf(location.href)
  // Remove only our own hiding rules when a switch is on. X owns its responsive layout.
  const css = [
    'html{scrollbar-width:thin} [data-deck-active]{outline:2px solid #1d9bf0!important;outline-offset:-2px}',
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
      ? `:is(main, [data-testid=primaryColumn]) :is(header, [data-testid=TopNavBar], nav:has([role=tablist]),
          [data-testid=primaryColumn] div:has(>div>div>div>div>div>:is([data-testid=settingsAppBar],[data-testid=app-bar-back])),
          [data-testid=cellInnerDiv]:has(a[href*="/i/lists/"][href$="/members"]),
          div:has(>a[href$="/header_photo"])):not(article *, [role=dialog] *, [role=banner],
          [data-testid=sidebarColumn] *, [data-testid=primaryColumn]) {
          display:none!important
        }`
      : '',
    '.deck-prior{margin-left:5px;padding:0 4px;border:none;cursor:pointer;color:inherit;background:transparent;font-size:15px;opacity:.6}.deck-prior:hover{color:#1d9bf0;opacity:1}',
    !prefs.prior ? '.deck-prior{display:none}' : '',
    !prefs.overlay ? '.deck-enlarge{display:none!important}' : '',
  ].join('\n')
  if (!sheet?.isConnected) {
    sheet = document.createElement('style')
    document.head.append(sheet)
  }
  if (sheet.textContent !== css) sheet.textContent = css
}

function scan() {
  scheduled = false
  if (!config || !document.body) return
  const { mode, prefs, en } = config
  const handle =
    get('a[data-testid=AppTabBar_Profile_Link]')?.getAttribute('href')?.split('/')[1] ||
    get('[data-testid=SideNav_AccountSwitcher_Button]')?.innerText.match(/@(\w+)/)?.[1]
  if (handle && isHandle(handle)) changed('identity', handle)
  if (mode !== 'column') return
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
  if (prefs.overlay) scanMedia(en, prefs.download, (expanded) => send('expand', expanded ? '1' : '0'))
}
function schedule() {
  if (!scheduled) {
    scheduled = true
    setTimeout(scan, 180)
  }
}
function tick() {
  if (!config || config.mode !== 'column' || !document.body) return
  const { prefs, busy, display, url } = config
  const input = drafting()
  changed('editing', input ? '1' : '0')
  const base = atBase(location.href, url)
  const status = reloadStatus(prefs.auto, base && location.pathname === '/home', scrollY, input, busy)
  if (new URL(url).pathname === '/home') changed('auto', status)
  if (status === 'running' && Date.now() >= next) {
    next = Date.now() + prefs.interval * 1000
    const newPosts = Array.from(document.querySelectorAll<HTMLElement>('main [role=button],main button')).find(
      (b) =>
        !b.closest('article') &&
        /^(?:新しいポストを表示|\d+\s*件のポスト(?:を表示)?|Show (?:\d+ |new )?posts)$/i.test(b.innerText?.trim()),
    )
    ;(newPosts || get('a[data-testid=AppTabBar_Home_Link]'))?.click()
  }
  if (display.minutes > 0) {
    if (!base || hovering || busy || input) changed('hard', 'paused')
    else {
      if (--hard <= 0) {
        hard = display.minutes * 60
        send('key', 'reload')
      }
      changed('hard', String(hard))
    }
  } else changed('hard', '')
}
function navigate(step: number) {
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
function action(key: string) {
  if (key === 'submit' && config?.mode === 'compose') {
    get(
      '[data-testid=tweetButton]:not([aria-disabled=true]),[data-testid=tweetButtonInline]:not([aria-disabled=true])',
    )?.click()
    return true
  }
  if (key === 'escape' && closeMedia()) return true
  if (config?.mode !== 'column') return false
  if (key === 'top' || key === 'bottom') {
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
  new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true })
  applyDisplay()
  scan()
  setInterval(tick, 1000)
  document.documentElement.addEventListener('mouseenter', () => {
    hovering = true
  })
  document.documentElement.addEventListener('mouseleave', () => {
    hovering = false
  })
}
if (process.isMainFrame && ['https://x.com', 'https://twitter.com'].includes(location.origin)) {
  ipc.on('config', (_, c: Config) => {
    if (c.display.minutes !== config?.display.minutes) hard = c.display.minutes * 60
    if (c.prefs.interval !== config?.prefs.interval) next = Date.now() + c.prefs.interval * 1000
    config = c
    applyDisplay()
    schedule()
  })
  ipc.on('command', (_, key: string) => action(key))
  window.addEventListener('DOMContentLoaded', start, { once: true })
  window.addEventListener(
    'keydown',
    (e) => {
      if (!e.isTrusted) return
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
      if (e.shiftKey && !e.ctrlKey) {
        e.preventDefault()
        send('wheel', String(e.deltaY || e.deltaX))
      } else if (Date.now() - lastWheel > 200) {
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
