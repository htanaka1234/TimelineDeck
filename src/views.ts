import {
  BrowserWindow,
  clipboard,
  ipcMain,
  Menu,
  powerMonitor,
  session,
  View,
  webContents,
  WebContentsView,
  type MenuItemConstructorOptions,
  type WebContents,
} from 'electron'
import path from 'node:path'
import {
  atBase,
  followsTimeline,
  isHandle,
  kindOf,
  postUrl,
  type PostMenuTarget,
  listId,
  validId,
  webUrl,
  xUrl,
  type Layout,
  type Mount,
  type Signal,
  type Topic,
} from './model'
import { defaultOperation, RateLimits, RefreshClock, timelineOperation, type RefreshTimer } from './refresh'
import { Extensions } from './extensions'
import { Snoozes } from './snooze-scheduler'
import { watchVisibility } from './visibility'
import { watchCaption } from './windows'

type RefreshMethod = 'capture' | 'home' | 'notice' | 'tab'
type Pane = {
  spec: Mount
  owner: BrowserWindow
  host: View
  view: WebContentsView
  ready: boolean
  editing: boolean
  failed: boolean
  previous?: string
  composerSeen: boolean
  pointed?: boolean
  nativeHover?: boolean
  swap?: NodeJS.Timeout
  viewer?: boolean
  rendered?: boolean
  timeout?: NodeJS.Timeout
  clock: RefreshClock
  lastTimer?: string
  operation?: string
  missedUpdates: number
  unreadPending?: number
  recovery?: boolean
  refresh?: {
    method: RefreshMethod
    phase: 'capture' | 'check' | 'click' | 'down' | 'up' | 'waiting' | 'settle' | 'cancel'
    request?: number
    timer: NodeJS.Timeout
  }
}
function watchesUnread({ mode, display, url }: Mount) {
  return mode === 'column' && display.refreshSeconds > 0 && kindOf(url) === 'notifications'
}

export function isXPage(url: string) {
  const u = webUrl(url)
  return (
    !!u &&
    u.protocol === 'https:' &&
    !u.port &&
    ['x.com', 'twitter.com', 'www.x.com', 'mobile.x.com', 'www.twitter.com', 'mobile.twitter.com'].includes(
      u.hostname,
    )
  )
}
export function isSystemIdle(minutes: number) {
  return minutes > 0 && powerMonitor.getSystemIdleTime() >= minutes * 60
}

export class Views {
  private panes = new Map<string, Pane>()
  private limits = new RateLimits()
  private snoozes = new Snoozes((profile) => this.sessionFor(profile))
  private pending = new Map<string, Pane>()
  private accounts = new Map<string, Promise<void>>()
  private configured = new Set<string>()
  private loginProfile = ''
  private layout?: Layout
  private sequence = 0
  private paused = false
  private idle = false
  private coveredOnly = false

  constructor(
    private win: BrowserWindow,
    private panels: Map<string, BrowserWindow>,
    private extensions: Extensions,
    private open: (url: string) => Promise<boolean>,
    private saveMedia: (format: string, data: unknown) => Promise<string>,
    test = false,
  ) {
    // OS idle time includes input outside this app. The synthetic wheel
    // events we send to individual columns must not count as user activity.
    const idleTimer = setInterval(() => this.checkIdle(), 1000)
    win.once('closed', () => clearInterval(idleTimer))
    watchCaption(win, () => (this.paused ? 0 : (this.layout?.top ?? 0)))
    watchVisibility(
      win,
      (paused, coveredOnly) => {
        this.paused = paused
        this.coveredOnly = coveredOnly
        if (paused) {
          this.sequence++
          for (const key of this.pending.keys()) this.cancelReload(key)
        }
        this.configure()
        if ((!paused || coveredOnly) && this.layout)
          void this.sync(this.layout).catch((err) => console.error('Layout:', err.message))
      },
      test,
    )
    ipcMain.on('guest', (e, type: string, value: string | PostMenuTarget) => {
      if (type === 'rendered' && e.senderFrame === e.sender.mainFrame && isXPage(e.sender.getURL())) {
        const incoming = [...this.pending.values()].find((p) => p.view.webContents === e.sender)
        if (incoming) {
          incoming.rendered = true
          this.finishReload(incoming.spec.key)
        }
        return
      }
      const pane = this.find(e.sender)
      if (!pane || e.senderFrame !== e.sender.mainFrame || !isXPage(e.sender.getURL())) return
      if (type === 'post-menu') {
        if (
          value &&
          typeof value === 'object' &&
          pane.spec.box &&
          pane.host.getVisible() &&
          ['column', 'search'].includes(pane.spec.mode)
        )
          this.postMenu(value, pane)
        return
      }
      if (typeof value !== 'string' || value.length > 8192) return
      if (type === 'snooze-change' && pane.spec.snoozedTopics?.length) this.snoozes.recheck(pane.spec.profile)
      else if (type === 'refresh-tick') this.refreshTick(pane, value)
      else if (type === 'notifications-increased' && pane.spec.mode === 'column') {
        const count = Number(value)
        if (!Number.isSafeInteger(count) || count <= 0) return
        // Let the normal clock handle pause conditions and rate limits.
        // Coalesce identical signals while loading, but keep a later
        // increase for the replacement page if its request already began.
        for (const target of this.panes.values()) {
          if (target.spec.profile !== pane.spec.profile || !watchesUnread(target.spec)) continue
          const next = this.pending.get(target.spec.key)
          if (!next) target.unreadPending = count
          else if (count !== target.unreadPending) next.unreadPending = count
        }
      } else if (type === 'incremental') {
        if (value === 'home' || value === 'notice' || value === 'capture' || value === 'short' || value === 'tab')
          void this.captureTimeline(pane, value)
        else if (value === 'ready') this.beginRefresh(pane)
        else if (value === 'done') this.uncover(pane)
      } else if (type === 'reading') {
        if (pane.refresh) this.stopRefresh(pane)
        if (this.pending.get(pane.spec.key)?.recovery) this.cancelReload(pane.spec.key)
      } else if (type === 'pointed') {
        pane.pointed = value === '1'
        if (pane.pointed) this.stopRefresh(pane)
        else {
          pane.nativeHover = false
          this.finishReload(pane.spec.key)
        }
      } else if (type === 'editing') {
        pane.editing = value === '1'
        if (pane.editing) this.cancelReload(pane.spec.key)
        this.configure()
      } else if (type === 'auth-options' && pane.spec.mode === 'login') this.report(pane, type, value)
      else if (type === 'identity' && isHandle(value)) this.report(pane, type, value)
      else if (type === 'avatar' && /^\w{1,15} (?:data:image\/png;base64,[A-Za-z0-9+/]+={0,2})?$/.test(value))
        this.report(pane, type, value)
      else if (type === 'listName' && listId(e.sender.getURL()) && value.length <= 160)
        this.report(pane, type, value)
      else if (type === 'external' && xUrl(value)) void this.open(xUrl(value))
      else if (type === 'expand' && pane.spec.mode === 'column') {
        pane.viewer = value === '1'
        if (pane.viewer) {
          this.stopRefresh(pane)
          this.cancelReload(pane.spec.key)
        }
        this.report(pane, type, value)
      } else if (type === 'prior' || type === 'drop') {
        if (xUrl(value)) this.report(pane, type, xUrl(value))
      } else if (type === 'key' && value === 'reload') this.command(pane.spec.key, value)
      else if (['key', 'focus', 'wheel', 'auto'].includes(type)) {
        if (type === 'key' && (value === 'search' || value === 'toolbar')) this.win.webContents.focus()
        this.report(pane, type, value)
      }
    })
    ipcMain.handle('save-media', async (e, format: string, data: unknown) => {
      const pane = this.find(e.sender)
      if (
        !pane ||
        !pane.spec.box ||
        !this.layout?.prefs.download ||
        e.senderFrame !== e.sender.mainFrame ||
        !isXPage(e.sender.getURL())
      )
        return 'error'
      return this.saveMedia(format, data)
    })
  }
  private find(wc: WebContents) {
    return [...this.panes.values()].find((p) => p.view.webContents === wc)
  }
  private clearMenuGuard?: () => void
  private guardMenuDismissal(menu: Menu, owner: BrowserWindow) {
    this.clearMenuGuard?.()
    // Windows can close the native popup first and dispatch the same press
    // to a WebContentsView several event loop turns later.
    const targets = webContents.getAllWebContents()
    let closed = false
    let pressed = false
    let timeout: NodeJS.Timeout | undefined
    const clear = () => {
      clearTimeout(timeout)
      for (const wc of targets) {
        if (wc.isDestroyed()) continue
        wc.off('before-mouse-event', intercept)
        wc.off('before-input-event', keyboard)
      }
      if (this.clearMenuGuard === clear) this.clearMenuGuard = undefined
    }
    function keyboard(_: Electron.Event, input: Electron.Input) {
      if (closed || input.key === 'Escape') clear()
    }
    function intercept(event: Electron.Event, mouse: Electron.MouseInputEvent) {
      if (mouse.button !== 'left') return
      if (mouse.type === 'mouseDown') {
        if (pressed) return clear() // The previous release was outside the window.
        event.preventDefault()
        pressed = true
        clearTimeout(timeout)
        if (!closed) menu.closePopup(owner)
      } else if (mouse.type === 'mouseUp') {
        // The popup may have consumed the down event itself.
        event.preventDefault()
        clear()
      }
    }
    this.clearMenuGuard = clear
    for (const wc of targets) {
      wc.on('before-mouse-event', intercept)
      wc.on('before-input-event', keyboard)
    }
    menu.once('menu-will-close', () => {
      closed = true
      // Bound the guard if dismissal was via Escape or outside the app.
      if (!pressed && this.clearMenuGuard === clear) timeout = setTimeout(clear, 350)
    })
  }
  postMenu(target: PostMenuTarget, pane?: Pane) {
    if (this.paused && !(this.coveredOnly && pane && pane.owner !== this.win && pane.owner.isVisible())) return
    const en = this.layout?.en
    const { text, body, author } = target
    const search = (value: string) => {
      if (!this.win.isDestroyed())
        this.win.webContents.send('signal', {
          key: pane?.spec.key || '',
          profile: pane?.spec.profile,
          type: 'post-search',
          value,
        } satisfies Signal)
    }
    const items: MenuItemConstructorOptions[] = []
    const hasText = typeof text === 'string' && text.length <= 65536 && !!text.trim()
    if (hasText && text !== body)
      items.push({ label: en ? 'Copy' : 'コピー', click: () => clipboard.writeText(text) })
    if (typeof body === 'string' && body.length <= 65536 && body.trim())
      items.push({ label: en ? 'Copy post text' : '本文をコピー', click: () => clipboard.writeText(body) })
    if (hasText)
      items.push(
        { label: en ? 'Search X' : 'Xで検索', click: () => search(text) },
        {
          label: en ? 'Search the web' : 'Webで検索',
          click: () => {
            const url = new URL('https://www.google.com/search')
            url.searchParams.set('q', text)
            void this.open(url.href)
          },
        },
      )
    if (typeof author === 'string' && isHandle(author))
      items.push({
        label: en ? 'Search @' + author : '@' + author + ' を検索',
        click: () => search('@' + author),
      })
    const openItem = (label: string, raw: unknown) => {
      if (typeof raw !== 'string' || raw.length > 8192) return
      const url = webUrl(raw)
      if (url) items.push({ label, click: () => void this.open(url.href) })
    }
    if (typeof target.post === 'string')
      openItem(en ? 'Open post in browser' : 'ポストをブラウザで開く', postUrl(target.post))
    openItem(en ? 'Open link in browser' : 'リンクをブラウザで開く', target.link)
    openItem(en ? 'Open image in browser' : '画像をブラウザで開く', target.image)
    if (!items.length) return
    const menu = Menu.buildFromTemplate(
      items.map((item) => ({
        ...item,
        click: (...args) => {
          this.clearMenuGuard?.()
          item.click?.(...args)
        },
      })),
    )
    const owner = pane?.owner ?? this.win
    menu.once('menu-will-show', () => this.guardMenuDismissal(menu, owner))
    if (owner === this.win) {
      // The native popup takes pointer events away from the title bar and the column.
      const setOpen = (open: boolean) => {
        if (owner.isDestroyed()) return
        owner.webContents.send('signal', { key: '', type: 'post-menu', value: open ? '1' : '0' } satisfies Signal)
        if (pane && !pane.view.webContents.isDestroyed())
          pane.view.webContents.send('command', open ? 'menu-open' : 'menu-close')
      }
      menu.once('menu-will-show', () => setOpen(true))
      menu.once('menu-will-close', () => setOpen(false))
    }
    menu.popup({ window: owner })
  }
  private report(p: Pane, type: string, value = '') {
    if (!this.win.isDestroyed() && this.panes.get(p.spec.key) === p)
      this.win.webContents.send('signal', {
        key: p.spec.key,
        type,
        value,
        profile: p.spec.profile,
      } satisfies Signal)
  }
  sessionFor(profile: string) {
    if (!validId(profile)) throw Error('Invalid profile')
    return session.fromPartition('persist:deck-' + profile)
  }
  prepare(profile: string, login = false) {
    if (!login && this.accounts.has(profile)) return this.accounts.get(profile)!
    const ses = this.sessionFor(profile)
    if (!this.configured.has(profile)) {
      this.configured.add(profile)
      ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'fullscreen'))
      ses.setPermissionCheckHandler((_wc, permission) => permission === 'fullscreen')
      const filter = { urls: ['https://*.x.com/*', 'https://*.twitter.com/*'] }
      const finish = (details: { id: number; url: string }) => {
        const operation = timelineOperation(new URL(details.url).pathname)
        if (operation) this.limits.end(profile + '/' + operation, details.id)
        return operation
      }
      const completed = (details: { id: number; webContentsId?: number }) => {
        for (const pane of this.panes.values()) {
          const refresh = pane.refresh
          if (
            refresh?.phase === 'waiting' &&
            refresh.request === details.id &&
            pane.view.webContents.id === details.webContentsId
          )
            return this.stopRefresh(pane, false)
        }
      }
      ses.webRequest.onCompleted(filter, completed)
      ses.webRequest.onErrorOccurred(filter, (details) => {
        finish(details)
        completed(details)
      })
      ses.webRequest.onBeforeRedirect(filter, finish)
      ses.webRequest.onResponseStarted(filter, (details) => {
        const operation = finish(details)
        if (
          !operation ||
          details.fromCache ||
          !details.responseHeaders ||
          !['GET', 'POST'].includes(details.method)
        )
          return
        const source = [...this.panes.values(), ...this.pending.values()].find(
          (p) => p.view.webContents.id === details.webContentsId,
        )
        if (source && atBase(source.view.webContents.getURL(), source.spec.url)) {
          const base = defaultOperation(source.spec.url)
          if (!base || (base === 'HomeTimeline' && /^Home(?:Latest)?Timeline$/.test(operation)))
            source.operation = operation
        }
        this.limits.observe(
          profile + '/' + operation,
          details.webContentsId,
          details.responseHeaders,
          details.statusCode,
          Date.now(),
        )
      })
      // X also polls independently of our own timers. Leave writes and sign-in alone.
      ses.webRequest.onBeforeRequest(filter, (request, respond) => {
        const path = new URL(request.url).pathname
        const operation = timelineOperation(path)
        const timeline =
          (request.method === 'GET' || request.method === 'POST') &&
          (operation ||
            /\/timelines?\/|\/statuses\/\w+_timeline\.json$|\/graphql\/[^/]+\/TweetDetail\/?$/i.test(path))
        if (!timeline) return respond({ cancel: false })
        // Columns can share an account/session. Stop only the originating timeline.
        const source = [...this.panes.values()].find((p) => p.view.webContents.id === request.webContentsId)
        const inPanel = this.coveredOnly && source && source.owner !== this.win && source.owner.isVisible()
        // Recheck before rejecting a request triggered by the first user
        // input after a pause. Keep sign-in, dialogs and manual loads usable.
        const column = source?.spec.mode === 'column' && source.ready
        if (column && this.idle) this.checkIdle()
        const cancel =
          (this.paused && !inPanel) || (this.idle && column) || !!source?.viewer || !!source?.spec.expanded
        if (!cancel && operation) {
          // An empty response is still a successful attempt. Count only the
          // expected operation in this exact column, never a sibling's traffic.
          if (
            source &&
            (source.operation === operation ||
              (defaultOperation(source.spec.url) === 'HomeTimeline' &&
                /^Home(?:Latest)?Timeline$/.test(operation)))
          ) {
            source.missedUpdates = 0
            // Wait for the actual response, which can outlast the wheel gesture.
            // Bound the wait so an interrupted connection cannot trap the cover.
            const refresh = source.refresh
            if (refresh && (refresh.phase === 'click' || refresh.phase === 'up')) {
              clearTimeout(refresh.timer)
              refresh.phase = 'waiting'
              refresh.request = request.id
              refresh.timer = setTimeout(() => this.stopRefresh(source, false), 18000)
            }
          }
          this.limits.begin(profile + '/' + operation, request.id, request.webContentsId)
        }
        respond({ cancel })
      })
      ses.on('will-download', (e) => e.preventDefault())
      ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|TimelineDeck)\/[^\s]+/gi, ''))
    }
    if (login) {
      this.loginProfile = profile
      return Promise.resolve()
    }
    if (!this.accounts.has(profile)) this.accounts.set(profile, this.extensions.attach(profile, ses))
    return this.accounts.get(profile)!
  }
  async cancelLogin(registered: string[]) {
    const id = this.loginProfile
    this.loginProfile = ''
    if (id && !registered.includes(id)) await this.forget(id)
  }
  private create(spec: Mount, current?: Pane) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.sessionFor(spec.profile),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, 'guest.cjs'),
        webSecurity: true,
        navigateOnDragDrop: false,
      },
    })
    const host = new View()
    host.setVisible(false)
    host.addChildView(view)
    this.win.contentView.addChildView(host)
    view.setBackgroundColor('#10151c')
    const wc = view.webContents
    const pane: Pane = {
      spec,
      host,
      view,
      owner: this.win,
      editing: false,
      failed: false,
      ready: false,
      composerSeen: false,
      operation: defaultOperation(spec.url),
      missedUpdates: 0,
      clock: new RefreshClock(),
    }
    if (current) {
      this.pending.set(spec.key, pane)
      wc.setBackgroundThrottling(false)
      this.position(pane)
      pane.timeout = setTimeout(() => this.cancelReload(spec.key, true), 45000)
    } else this.panes.set(spec.key, pane)
    const fail = (msg: string) => {
      if (this.pending.get(spec.key) === pane) return this.cancelReload(spec.key, true)
      if (this.panes.get(spec.key) !== pane) return
      pane.failed = true
      this.uncover(pane)
      pane.editing = false
      host.setVisible(false)
      this.report(pane, 'error', msg)
      this.configure()
    }
    wc.setWindowOpenHandler(({ url }) => {
      if (webUrl(url)) void this.open(url)
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e, url) => {
      if (isXPage(url)) return
      e.preventDefault()
      if (webUrl(url)) void this.open(url)
    })
    wc.on('will-redirect', (e, url, _inPlace, main) => {
      if (main && !isXPage(url)) {
        e.preventDefault()
        fail('External redirect')
      }
    })
    wc.on('focus', () => this.report(pane, 'focus'))
    // X is a separate native view. Its DOM can miss pointer events while it is
    // rendering, navigating or swapping after a reload. Observe the mouse first.
    let fullscreen = false
    if (spec.mode === 'column') {
      let previous = ''
      let lastSent = 0
      wc.on('before-mouse-event', (_, { type, x, y, modifiers }) => {
        const box = pane.spec.box
        if (!box || !host.getVisible() || pane.viewer || pane.spec.expanded || fullscreen) return
        if (type === 'mouseLeave') {
          previous = ''
          pane.nativeHover = false
          this.finishReload(spec.key)
          this.report(pane, 'edge', 'leave')
          return
        }
        if (type !== 'mouseMove' || modifiers?.some((m) => m.toLowerCase().endsWith('buttondown'))) return
        if (pane.refresh) this.stopRefresh(pane)
        // Clipping a native view under a title or scrollbar can itself send a
        // move. Only the exposed part of the timeline owns pointer movement.
        if (box.clip && (box.y + y < box.clip.y || box.y + y >= box.clip.y + box.clip.height)) return
        if (this.pending.has(spec.key)) pane.nativeHover = true
        const edge = y < 30 ? 'title:' + Math.round(x / 4) * 4 : y >= box.height - 18 ? 'bottom' : 'body'
        const now = Date.now()
        if (edge === previous && now - lastSent < 150) return
        previous = edge
        lastSent = now
        this.report(pane, 'edge', edge)
      })
    }
    wc.on('did-start-loading', () => this.report(pane, 'loading', '1'))
    wc.on('did-stop-loading', () => {
      this.report(pane, 'loading', '0')
      if (this.pending.get(spec.key) === pane) this.finishReload(spec.key)
    })
    wc.on('did-start-navigation', (_e, url, inPlace, main) => {
      if (main && this.panes.get(spec.key) === pane) this.cancelReload(spec.key)
      if (main && pane.refresh && !(inPlace && atBase(url, pane.spec.url))) {
        if (inPlace) this.stopRefresh(pane)
        else this.uncover(pane)
      }
      if (main && !inPlace) {
        if (pane.viewer) this.report(pane, 'expand', '0')
        pane.viewer = false
        pane.rendered = false
        pane.ready = false
        pane.editing = false
        this.configure()
      }
    })
    wc.on('did-fail-load', (_e, code, desc, _u, main) => {
      if (main && code !== -3) fail(desc)
    })
    wc.on('render-process-gone', (_e, d) => fail(d.reason))
    const location = () => {
      const current = wc.getURL()
      if (!isXPage(current)) return
      const path = new URL(current).pathname
      this.report(pane, 'location', current)
      if (spec.mode === 'compose') {
        if (/^\/compose\/(post|tweet)/.test(path)) pane.composerSeen = true
        else if (pane.composerSeen && !/^\/i\/flow\//.test(path)) {
          pane.composerSeen = false
          if (pane.spec.box) this.report(pane, 'close')
        }
      }
      pane.previous = undefined
      this.configure()
    }
    wc.on('did-navigate', (_e, _url, status) => {
      if (this.pending.get(spec.key) === pane && status >= 400) return fail('HTTP ' + status)
      location()
    })
    wc.on('did-navigate-in-page', (_e, _u, main) => {
      if (main) location()
    })
    wc.on('dom-ready', () => {
      if (!isXPage(wc.getURL())) return
      pane.ready = true
      pane.failed = false
      pane.previous = undefined
      this.report(pane, 'error', '')
      this.position(pane)
      this.configure()
    })
    wc.on('enter-html-full-screen', () => {
      fullscreen = true
      if (this.layout?.prefs.mediaViewer) this.report(pane, 'expand', '1')
    })
    wc.on('leave-html-full-screen', () => {
      fullscreen = false
      if (!pane.viewer) this.report(pane, 'expand', '0')
    })
    const history = current?.view.webContents.navigationHistory
    const load =
      history && history.length() > 1
        ? wc.navigationHistory.restore({ entries: history.getAllEntries(), index: history.getActiveIndex() })
        : current
          ? wc.loadURL(current.view.webContents.getURL(), { extraHeaders: 'Cache-Control: no-cache\r\n' })
          : wc.loadURL(spec.url)
    void load.catch((err) => {
      if (!wc.isDestroyed() && err.code !== 'ERR_ABORTED') fail(err.code || err.message)
    })
    return pane
  }
  private get updatesPaused() {
    return this.paused || this.idle
  }
  private checkIdle() {
    if (!this.layout || this.win.isDestroyed()) return
    const idle = isSystemIdle(this.layout.prefs.idleMinutes)
    if (idle === this.idle) return
    this.idle = idle
    this.win.webContents.send('signal', { key: '', type: 'idle', value: idle ? '1' : '0' } satisfies Signal)
    if (idle) for (const key of this.pending.keys()) this.cancelReload(key)
    this.configure()
  }
  private refreshTick(p: Pane, state: string) {
    if (!this.layout || p.spec.mode !== 'column' || !p.ready || p.failed || p.refresh || this.updatesPaused) return
    const { url, display, profile } = p.spec
    const interval = display.refreshSeconds
    const now = Date.now()
    const wc = p.view.webContents
    const active =
      (state === 'ready' || state === 'notice') &&
      !this.busy() &&
      !this.pending.has(p.spec.key) &&
      !p.pointed &&
      !p.viewer &&
      !p.spec.expanded &&
      atBase(wc.getURL(), url)
    p.clock.start(interval, active, now)
    if (!interval) return
    const bucket = profile + '/' + p.operation
    let demand = 0
    for (const other of this.panes.values()) {
      if (other.spec.profile === profile && other.operation === p.operation) demand += other.clock.demand
    }
    const { factor, wait } = this.limits.pace(bucket, demand, now)
    const { timer, run } = p.clock.update(
      factor,
      wait,
      !!p.unreadPending || state === 'notice' || state === 'pending',
      () => this.limits.take(bucket, wc.id, now),
    )
    this.reportTimer(p, timer)
    if (!run) return
    if (followsTimeline(url, interval)) {
      // A navigation can discard the command before the guest acknowledges it.
      p.timeout = setTimeout(() => this.finishClock(p), 5000)
      wc.send('command', p.missedUpdates === 1 ? 'retry-timeline' : 'refresh-timeline')
    } else this.command(p.spec.key, 'reload')
  }
  private reportTimer(p: Pane, timer: RefreshTimer) {
    const encoded = JSON.stringify(timer)
    if (p.lastTimer !== encoded) {
      p.lastTimer = encoded
      this.report(p, 'timer', encoded)
    }
  }
  private finishClock(p: Pane) {
    if (p.refresh || this.pending.has(p.spec.key)) return
    clearTimeout(p.timeout)
    const timer = p.clock.complete(Date.now())
    if (timer) this.reportTimer(p, timer)
  }
  private canRefresh(p: Pane) {
    const { spec } = p
    const wc = p.view.webContents
    return (
      spec.mode === 'column' &&
      followsTimeline(spec.url, spec.display.refreshSeconds) &&
      !this.limits.exhausted(spec.profile + '/' + p.operation, Date.now()) &&
      this.panes.get(spec.key) === p &&
      !this.pending.has(spec.key) &&
      !this.updatesPaused &&
      !this.busy() &&
      !p.pointed &&
      !p.viewer &&
      !spec.expanded &&
      !p.failed &&
      p.ready &&
      p.host.getVisible() &&
      !wc.isDestroyed() &&
      !wc.isLoadingMainFrame() &&
      atBase(wc.getURL(), spec.url)
    )
  }
  // Start every automatic action, including Home and the new-post banner,
  // only after the renderer has painted the previous frame.
  private async captureTimeline(p: Pane, method: RefreshMethod | 'short') {
    clearTimeout(p.timeout)
    if (p.refresh || !this.canRefresh(p)) return this.finishClock(p)
    const monitored = p.operation === 'SearchTimeline' || p.operation === 'ListLatestTweetsTimeline'
    if (monitored && (method === 'capture' || method === 'short') && p.missedUpdates >= 2) {
      p.missedUpdates = 0
      const next = this.create(p.spec, p)
      next.recovery = true
      this.configure()
      return
    }
    if (method === 'short') {
      if (monitored) p.missedUpdates++
      return this.finishClock(p)
    }
    const wc = p.view.webContents
    const refresh = (p.refresh = { method, phase: 'capture', timer: setTimeout(() => this.stopRefresh(p), 5000) })
    try {
      const image = await wc.capturePage()
      if (p.refresh !== refresh) return
      if (image.isEmpty() || !this.canRefresh(p)) return this.uncover(p)
      this.report(p, 'still', image.toDataURL())
    } catch {
      if (p.refresh === refresh) this.uncover(p)
    }
  }
  private beginRefresh(p: Pane) {
    const refresh = p.refresh
    if (!refresh || refresh.phase !== 'check') return
    if (!this.canRefresh(p)) return this.stopRefresh(p)
    clearTimeout(refresh.timer)
    refresh.phase = 'click'
    const wc = p.view.webContents
    wc.setBackgroundThrottling(false)
    this.position(p)
    if (refresh.method === 'capture') return this.turnWheel(p, 'down')
    if (refresh.method === 'tab') p.missedUpdates++
    // Re-selecting Home sometimes changes history without starting a request.
    // In that case reuse the current cover for the wheel gesture.
    refresh.timer = setTimeout(
      () => {
        if (refresh.method === 'home') this.turnWheel(p, 'down')
        else this.stopRefresh(p, false)
      },
      refresh.method === 'home' ? 1200 : 650,
    )
    wc.send('command', 'activate-' + refresh.method)
  }
  private turnWheel(p: Pane, direction: 'down' | 'up') {
    const refresh = p.refresh
    if (!refresh || refresh.phase !== (direction === 'down' ? 'click' : 'down')) return
    if (!this.canRefresh(p)) return this.stopRefresh(p)
    const wc = p.view.webContents
    clearTimeout(refresh.timer)
    refresh.phase = direction
    const down = direction === 'down'
    const { width, height } = p.view.getBounds()
    const distance = Math.max(980, height + 80)
    if (down && (p.operation === 'SearchTimeline' || p.operation === 'ListLatestTweetsTimeline')) p.missedUpdates++
    refresh.timer = setTimeout(
      () => (down ? this.turnWheel(p, 'up') : this.stopRefresh(p, false)),
      // The offscreen view can dispatch the final scroll event a frame
      // or more than a second after sendInputEvent. A request ends this wait early.
      down ? 1800 : 2400,
    )
    wc.sendInputEvent({
      type: 'mouseWheel',
      x: Math.floor(width / 2),
      y: Math.floor(height / 2),
      deltaX: 0,
      deltaY: down ? -distance : distance + 170,
      canScroll: true,
      hasPreciseScrollingDeltas: true,
    })
  }
  private stopRefresh(p: Pane, interrupted = true) {
    const refresh = p.refresh
    if (!refresh || refresh.phase === 'cancel' || (!interrupted && refresh.phase === 'settle')) return
    const wc = p.view.webContents
    if (refresh.phase === 'capture' || wc.isDestroyed()) return this.uncover(p)
    if (interrupted && refresh.phase === 'down' && p.missedUpdates) p.missedUpdates--
    clearTimeout(refresh.timer)
    const quiet = refresh.phase === 'up' && !refresh.request
    refresh.phase = interrupted ? 'cancel' : 'settle'
    wc.send('command', interrupted ? 'refresh-cancel' : quiet ? 'refresh-quiet' : 'refresh-settle')
    refresh.timer = setTimeout(() => this.uncover(p), interrupted ? 1200 : 4000)
  }
  private uncover(p: Pane) {
    if (!p.refresh) return this.finishClock(p)
    clearTimeout(p.refresh.timer)
    p.refresh = undefined
    if (!p.view.webContents.isDestroyed() && !this.win.isDestroyed()) {
      this.position(p)
      p.view.webContents.setBackgroundThrottling(true)
    }
    this.report(p, 'still', '')
    this.finishClock(p)
    this.finishReload(p.spec.key)
  }
  // Keep the current page interactive until both the navigation and X's asynchronous render have finished.
  private finishReload(key: string, settled = false) {
    const next = this.pending.get(key)
    const old = this.panes.get(key)
    if (
      !next?.rendered ||
      !next.ready ||
      !old ||
      old.refresh ||
      old.viewer ||
      old.spec.expanded ||
      this.paused ||
      next.view.webContents.isLoading()
    )
      return
    clearTimeout(next.timeout)
    if (old.pointed || old.nativeHover) return
    if (next.recovery && (this.busy() || !old.host.getVisible() || !old.spec.display.refreshSeconds))
      return this.cancelReload(key)
    // The guest's mouseenter IPC can arrive just after its replacement
    // reports ready. Recheck after that handoff before swapping any column.
    if (!settled) {
      next.swap ??= setTimeout(() => {
        next.swap = undefined
        if (this.pending.get(key) === next) this.finishReload(key, true)
      }, 120)
      return
    }
    const focused = old.view.webContents.isFocused()
    this.pending.delete(key)
    this.panes.set(key, next)
    this.position(next)
    next.view.webContents.setBackgroundThrottling(true)
    if (old.clock.refreshing) {
      next.clock = old.clock
      this.finishClock(next)
    }
    this.dispose(old)
    this.report(next, 'location', next.view.webContents.getURL())
    this.report(next, 'loading', '0')
    this.configure()
    if (focused && next.host.getVisible()) next.view.webContents.focus()
  }
  private cancelReload(key: string, failed = false) {
    const next = this.pending.get(key)
    if (!next) return
    this.pending.delete(key)
    this.dispose(next)
    const current = this.panes.get(key)
    if (current) {
      if (watchesUnread(current.spec))
        current.unreadPending = next.unreadPending ?? (failed ? undefined : current.unreadPending)
      this.finishClock(current)
    }
    if (failed && current) this.report(current, 'reloadFailed')
    this.configure()
  }
  private busy() {
    return (
      this.layout?.busy ||
      [...this.panes.values()].some((p) => p.spec.mode === 'column' && p.editing && !p.viewer && !p.spec.expanded)
    )
  }
  private configure() {
    if (!this.layout) return
    const { prefs, en } = this.layout
    const paused = this.busy()
    const topics = new Map<string, Topic[]>()
    const visible = new Set<string>()
    const watched = new Set<string>()
    for (const p of this.panes.values()) {
      const { spec } = p
      if (watchesUnread(spec)) watched.add(spec.profile)
      if (spec.mode !== 'column' || !spec.snoozedTopics?.length || new URL(spec.url).pathname !== '/home') continue
      topics.set(spec.profile, spec.snoozedTopics)
      if (
        !this.updatesPaused &&
        p.ready &&
        !p.failed &&
        !p.viewer &&
        !spec.expanded &&
        p.host.getVisible() &&
        atBase(p.view.webContents.getURL(), spec.url)
      )
        visible.add(spec.profile)
    }
    this.snoozes.sync(topics, visible)
    for (const p of [...this.panes.values(), ...this.pending.values()]) {
      if (!p.ready || p.view.webContents.isDestroyed()) continue
      if (p.refresh && !this.canRefresh(p)) this.stopRefresh(p)
      if (
        this.updatesPaused ||
        p.viewer ||
        p.spec.expanded ||
        !p.host.getVisible() ||
        !p.spec.display.refreshSeconds
      )
        p.clock.pause()
      const { box, ...spec } = p.spec
      const config = {
        ...spec,
        prefs,
        en,
        busy: paused || this.pending.has(spec.key),
        paused: this.updatesPaused,
        visible: p.host.getVisible(),
        staging: this.pending.get(spec.key) === p,
        watchNotifications: spec.mode === 'column' && watched.has(spec.profile),
      }
      const encoded = JSON.stringify(config)
      if (p.previous !== encoded) {
        p.previous = encoded
        p.view.webContents.send('config', config)
      }
    }
  }
  private attach(p: Pane, owner: BrowserWindow) {
    if (p.owner === owner) return
    p.host.setVisible(false)
    if (!p.owner.isDestroyed()) p.owner.contentView.removeChildView(p.host)
    owner.contentView.addChildView(p.host)
    p.owner = owner
  }
  // Detach before the dialog's native view tree is destroyed. The preloaded
  // composer stays alive, but a stale layout must never cover the deck.
  detach(owner: BrowserWindow) {
    if (this.win.isDestroyed()) return
    for (const pane of this.panes.values()) {
      if (pane.owner === owner) this.attach(pane, this.win)
    }
  }
  private position(p: Pane) {
    const b = p.spec.box
    const owner = p.spec.mode === 'column' || p.spec.key === 'quick' ? this.win : this.panels.get(p.spec.key)
    if (!b || p.failed || !owner || owner.isDestroyed()) {
      p.host.setVisible(false)
      return
    }
    this.attach(p, owner)
    const [width, height] = owner.getContentSize()
    // Only clip the host. X keeps its viewport and scroll position as overlays come and go.
    const clip = b.clip ?? b
    const left = Math.max(p.spec.mode === 'column' ? this.layout!.left : 0, clip.x)
    const top = Math.max(0, clip.y)
    const visible = Math.min(clip.x + clip.width, width) - left
    const bottom = Math.min(clip.y + clip.height, height)
    if (visible <= 0 || bottom <= top) {
      p.host.setVisible(false)
      return
    }
    // Preserve X's viewport and visibility while the shell shows the captured frame.
    const parked = p.refresh && !['capture', 'check'].includes(p.refresh.phase)
    p.host.setBounds({ x: parked ? -visible : left, y: top, width: visible, height: bottom - top })
    p.view.setBounds({ x: b.x - left, y: b.y - top, width: b.width, height: b.height })
    p.host.setVisible(this.panes.get(p.spec.key) === p)
  }
  async sync(data: Layout) {
    const ticket = ++this.sequence
    const idleChanged = this.layout?.prefs.idleMinutes !== data.prefs.idleMinutes
    this.layout = data
    if (idleChanged) this.checkIdle()
    if (this.paused && !this.coveredOnly) return
    const mounts = data.mounts.filter((m) => validId(m.profile) && isXPage(m.url))
    // A child may cover the entire timeline while its own contents are still in use.
    const active = this.paused ? mounts.filter((m) => this.panels.get(m.key)?.isVisible()) : mounts
    await Promise.all(active.map((m) => this.prepare(m.profile, m.mode === 'login')))
    if (ticket !== this.sequence || this.win.isDestroyed()) return
    for (const [key, p] of this.panes) {
      if (!mounts.some((m) => key === m.key && p.spec.url === m.url && p.spec.profile === m.profile))
        this.remove(key)
    }
    for (const spec of active) {
      const existing = this.panes.get(spec.key)
      const pane = existing || this.create(spec)
      const show = !pane.spec.box && !!spec.box
      if (pane.refresh && (pane.spec.box?.width !== spec.box?.width || pane.spec.box?.height !== spec.box?.height))
        this.stopRefresh(pane)
      if (pane.spec.display.refreshSeconds !== spec.display.refreshSeconds) {
        pane.clock = new RefreshClock()
        if (!spec.display.refreshSeconds) pane.unreadPending = undefined
        pane.lastTimer = undefined
      }
      pane.spec = spec
      if (spec.expanded) this.cancelReload(spec.key)
      this.position(pane)
      const next = this.pending.get(spec.key)
      if (next) {
        next.spec = spec
        if (!spec.display.refreshSeconds) next.unreadPending = undefined
        this.position(next)
      }
      if (spec.mode === 'compose') {
        const wc = pane.view.webContents
        if (show) wc.focus()
        // A successful post can turn the warm composer into /home.
        if (!spec.box && pane.ready && !wc.isLoading() && !wc.getURL().startsWith(spec.url)) {
          pane.ready = false
          void wc.loadURL(spec.url).catch(() => {})
        }
      }
    }
    this.configure()
  }
  private remove(key: string) {
    this.cancelReload(key)
    const p = this.panes.get(key)!
    this.uncover(p)
    this.panes.delete(key)
    this.dispose(p)
  }
  private dispose(p: Pane) {
    clearTimeout(p.timeout)
    clearTimeout(p.swap)
    if (!p.owner.isDestroyed()) p.owner.contentView.removeChildView(p.host)
    if (!p.view.webContents.isDestroyed()) p.view.webContents.close()
  }
  clear() {
    this.snoozes.sync(new Map(), new Set())
    ++this.sequence
    for (const key of this.panes.keys()) this.remove(key)
  }
  async forget(id: string) {
    ++this.sequence
    for (const [key, p] of this.panes) if (p.spec.profile === id) this.remove(key)
    this.configure()
    this.extensions.detach(id)
    this.accounts.delete(id)
    this.limits.forget(id)
    const ses = this.sessionFor(id)
    await ses.clearData()
    await ses.clearCache()
  }
  command(key: string, action: string) {
    if (this.paused && action !== 'header-leave' && !(this.coveredOnly && this.panels.get(key)?.isVisible()))
      return
    const pane = this.panes.get(key)
    if (!pane) return
    const wc = pane.view.webContents
    if (action === 'still-ready') {
      if (pane.refresh?.phase === 'capture' && this.canRefresh(pane)) {
        pane.refresh.phase = 'check'
        wc.send('command', pane.refresh.method === 'capture' ? 'wheel-check' : 'refresh-check')
      }
      return
    }
    if (action === 'still-cancel') return this.stopRefresh(pane)
    if (pane.refresh && !['header-leave', 'header-enter'].includes(action)) this.stopRefresh(pane)
    if (action === 'reload' || action === 'base') {
      if (pane.viewer || pane.spec.expanded) return
      this.report(pane, 'error', '')
      if (pane.failed || action === 'base') {
        pane.failed = false
        void wc.loadURL(pane.spec.url).catch(() => {})
      } else if (pane.spec.mode === 'column' && pane.ready && isXPage(wc.getURL())) {
        if (this.pending.has(key)) return
        this.create(pane.spec, pane)
        this.configure()
      } else if (!wc.isLoading()) wc.reloadIgnoringCache()
    } else if (action === 'back') {
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
      else this.command(key, 'base')
    } else if (action === 'focus') wc.focus()
    else {
      if (action.startsWith('auth:') && pane.spec.mode === 'login') wc.focus()
      wc.send('command', action)
    }
  }
}
