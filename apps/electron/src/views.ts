import { tickRefresh, type RefreshTarget } from '@timelinedeck/core/auto-refresh'
import { guestConfig, isXPage, watchesUnread, type ViewLayout } from '@timelinedeck/core/layout'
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
  columnUrl,
  followsTimeline,
  isHandle,
  kindOf,
  postUrl,
  type PostMenuTarget,
  listId,
  validId,
  webUrl,
  xUrl,
  type Box,
  type Mount,
  type Signal,
  type State,
  type Topic,
} from '@timelinedeck/core/model'
import type { LinkDestination } from '@timelinedeck/core/workspace'
import { filtersBy, showsRegions } from '@timelinedeck/core/filters'
import {
  defaultOperation,
  RateLimits,
  RefreshClock,
  timelineOperation,
  type RefreshTimer,
} from '@timelinedeck/core/refresh'
import { Extensions } from './extensions'
import { Snoozes } from './snooze-scheduler'
import { Regions } from './regions'
import { ProfilePreviews } from './account-pages'
import { watchVisibility } from './visibility'
import { TileLifecycle } from './tile-lifecycle'
import { TimelineLoads } from './timeline-loads'
import { activateOnFirstClick, guardsPageClicks, watchCaption } from './windows'
import { headButton, nearHeadButton, type Head } from '@timelinedeck/core/timeline-heads'
import { trackShift, WebTiles } from './web-tiles'
import { clipView } from './view-bounds'

type RefreshMethod = 'capture' | 'home' | 'notice' | 'tab'
type Pane = RefreshTarget & {
  shift: () => boolean
  owner?: Views
  list?: { id: string; name: string }
  heads?: Head[]
  headButtons?: string
  clip?: Box
  host: View
  view: WebContentsView
  lifecycle?: TileLifecycle
  ready: boolean
  editing?: 'draft' | 'dialog'
  failed: boolean
  previous?: string
  tileNumber?: number
  composerSeen: boolean
  pointed?: boolean
  nativeHover?: boolean
  swap?: NodeJS.Timeout
  viewer?: boolean
  quoteVideo?: boolean
  rendered?: boolean
  initial?: boolean
  initialTimer?: NodeJS.Timeout
  timeout?: NodeJS.Timeout
  lastTimer?: string
  recovery?: boolean
  refresh?: {
    method: RefreshMethod
    cover: 'dom' | 'image'
    phase: 'capture' | 'check' | 'click' | 'down' | 'up' | 'waiting' | 'settle' | 'cancel'
    request?: number
    timer: NodeJS.Timeout
  }
}
export function isSystemIdle(minutes: number) {
  return minutes > 0 && powerMonitor.getSystemIdleTime() >= minutes * 60
}

// One webRequest listener per account. Route by the actual requesting
// WebContents, including replacement pages while a reload is in progress.
export class ViewSessions {
  readonly loads: TimelineLoads<Pane>
  readonly limits = new RateLimits()
  readonly regions = new Regions()
  readonly previews = new ProfilePreviews()
  readonly snoozes = new Snoozes((profile) => this.sessionFor(profile))
  readonly owners = new Map<number, Pane>()
  private parked = new Map<
    string,
    { deck: string; pane: Pane; expires: number; timer: NodeJS.Timeout; muted: boolean }
  >()
  readonly windows = new Set<Views>()
  private accounts = new Map<string, Promise<void>>()
  private configured = new Set<string>()
  private loginProfile = ''

  constructor(
    private extensions: Extensions,
    readonly avatar: (profile: string, value: string) => void,
    private readonly limitsChanged: () => void,
    loadOrder: () => Iterable<Views>,
  ) {
    this.loads = new TimelineLoads(function* () {
      for (const views of loadOrder()) yield* views.timelinePanes()
    })
    ipcMain.on('guest', (event, type, value) => this.owners.get(event.sender.id)?.owner?.guest(event, type, value))
    ipcMain.handle(
      'save-media',
      (event, format, data) => this.owners.get(event.sender.id)?.owner?.download(event, format, data) ?? 'error',
    )
  }
  // Keep only the native timeline and its clock. The shell can be destroyed
  // and the same column can later be mounted in another BrowserWindow.
  park(deck: string, pane: Pane, expires: number) {
    const key = deck + '/' + pane.spec.key
    this.discard(key)
    const wc = pane.view.webContents
    const muted = wc.isAudioMuted()
    wc.setAudioMuted(true)
    pane.owner = undefined
    pane.lifecycle?.setHidden(pane.editing !== 'draft')
    // Rate-limit pacing can stretch a long interval beyond Node's timer limit.
    const schedule = (): NodeJS.Timeout =>
      setTimeout(
        () => {
          const saved = this.parked.get(key)
          if (saved?.pane !== pane) return
          if (Date.now() >= expires) this.discard(key)
          else saved.timer = schedule()
        },
        Math.min(2 ** 31 - 1, Math.ceil(expires - Date.now())),
      )
    this.parked.set(key, { deck, pane, expires, timer: schedule(), muted })
  }
  take(deck: string, spec: Mount) {
    const key = deck + '/' + spec.key
    const saved = this.parked.get(key)
    if (!saved) return
    const { pane, expires, timer, muted } = saved
    const wc = pane.view.webContents
    if (
      Date.now() >= expires ||
      wc.isDestroyed() ||
      pane.failed ||
      spec.profile !== pane.spec.profile ||
      spec.url !== pane.spec.url ||
      spec.display.refreshSeconds !== pane.spec.display.refreshSeconds
    ) {
      this.discard(key)
      return
    }
    this.parked.delete(key)
    clearTimeout(timer)
    wc.setAudioMuted(muted)
    return pane
  }
  private discard(key: string) {
    const saved = this.parked.get(key)
    if (!saved) return
    this.parked.delete(key)
    clearTimeout(saved.timer)
    this.close(saved.pane)
  }
  prune(state?: State) {
    for (const [key, { deck, pane, expires }] of this.parked) {
      const column = state?.decks.find((d) => d.id === deck)?.columns.find((c) => c.id === pane.spec.key)
      const profile = state?.profiles.find((p) => p.id === pane.spec.profile)
      if (
        !column ||
        !profile ||
        column.profile !== profile.id ||
        columnUrl(column, profile) !== pane.spec.url ||
        column.refreshSeconds !== pane.spec.display.refreshSeconds ||
        expires <= Date.now()
      )
        this.discard(key)
    }
  }
  close(pane: Pane) {
    const wc = pane.view.webContents
    pane.owner = undefined
    if (wc.isDestroyed()) return
    this.owners.delete(wc.id)
    wc.close()
  }
  updateSnoozes() {
    const topics = new Map<string, Topic[]>()
    const visible = new Set<string>()
    for (const window of this.windows) window.collectTopics(topics, visible)
    this.snoozes.sync(topics, visible)
  }
  demand(profile: string, operation?: string) {
    let total = 0
    for (const window of this.windows) total += window.demand(profile, operation)
    return total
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
        const pane = this.owners.get(details.webContentsId ?? -1)
        pane?.owner?.completed(pane, details.id)
      }
      ses.webRequest.onCompleted(filter, completed)
      ses.webRequest.onErrorOccurred(filter, (details) => {
        finish(details)
        completed(details)
      })
      ses.webRequest.onBeforeRedirect(filter, finish)
      ses.webRequest.onResponseStarted(filter, (details) => {
        this.regions.response(details.webContentsId, details.statusCode, details.responseHeaders)
        this.previews.response(details)
        const operation = finish(details)
        if (
          !operation ||
          details.fromCache ||
          !details.responseHeaders ||
          !['GET', 'POST'].includes(details.method)
        )
          return
        const source = this.owners.get(details.webContentsId ?? -1)
        if (source?.owner && atBase(source.view.webContents.getURL(), source.spec.url)) {
          const base = defaultOperation(source.spec.url)
          if (!base || (base === 'HomeTimeline' && /^Home(?:Latest)?Timeline$/.test(operation)))
            source.operation = operation
        }
        if (
          this.limits.observe(
            profile + '/' + operation,
            details.webContentsId,
            details.responseHeaders,
            details.statusCode,
            Date.now(),
          )
        )
          this.limitsChanged()
      })
      // X also polls independently of our own timers. Leave writes and sign-in alone.
      ses.webRequest.onBeforeRequest(filter, (request, respond) => {
        if (this.previews.limited(request)) return respond({ cancel: true })
        const path = new URL(request.url).pathname
        const operation = timelineOperation(path)
        const detail = /\/graphql\/[^/]+\/TweetDetail\/?$/i.test(path)
        const timeline =
          (request.method === 'GET' || request.method === 'POST') &&
          (operation || detail || /\/timelines?\/|\/statuses\/\w+_timeline\.json$/i.test(path))
        if (!timeline) return respond({ cancel: false })
        // Columns can share an account/session. Stop only the originating timeline.
        const pane = this.owners.get(request.webContentsId ?? -1)
        // A quoted preview can require X's post-detail player. Keep the
        // originating timeline paused even while X resolves that post.
        const cancel = pane ? !pane.owner || pane.owner.beforeRequest(pane, request.id, operation, detail) : false
        if (!cancel && operation) {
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

  async forget(id: string) {
    for (const window of this.windows) window.forget(id)
    this.extensions.detach(id)
    this.accounts.delete(id)
    this.limits.forget(id)
    this.limitsChanged()
    this.regions.forget(id)
    this.previews.forget(id)
    const ses = this.sessionFor(id)
    await ses.clearData()
    await ses.clearCache()
  }
}
export class Views {
  private web: WebTiles
  private panes = new Map<string, Pane>()
  private arriving = new Set<string>()
  private pending = new Map<string, Pane>()
  private layout?: ViewLayout
  private sequence = 0
  private paused = false
  private exposed: (box: Box) => boolean = () => true
  private idle = false
  private guarded: boolean | undefined = false

  constructor(
    private win: BrowserWindow,
    private sessions: ViewSessions,
    private open: (url: string, profile?: string, destination?: LinkDestination) => Promise<boolean>,
    private state: () => State,
    private prepareWeb: () => Promise<Electron.Session>,
    private saveMedia: (format: string, data: unknown) => Promise<string>,
    test = false,
    isDeck = true,
  ) {
    this.web = new WebTiles(win, open, (target, key) => this.postMenu(target, undefined, key))
    this.sessions.windows.add(this)
    win.once('closed', () => {
      this.sessions.windows.delete(this)
      this.clear()
    })
    if (!isDeck) return
    const clearNumbers = () => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed())
        win.webContents.send('signal', { type: 'tile-numbers', key: '', value: '0' } satisfies Signal)
    }
    win.on('blur', clearNumbers)
    activateOnFirstClick(win, (x, y, wheel) => this.pageClick(x, y, wheel))
    win.webContents.on('dom-ready', () => {
      this.guarded = undefined
      activateOnFirstClick(win)
    })
    // Recheck after Windows delivers the foreground and activation messages.
    const check = () => setImmediate(() => this.updateActivation())
    win
      .on('focus', check)
      .on('blur', check)
      .on('show', check)
      .on('restore', check)
      .on('always-on-top-changed', check)
    // OS idle time includes input outside this app. The synthetic wheel
    // events we send to individual columns must not count as user activity.
    const idleTimer = setInterval(() => {
      // Local focus events alone can miss an OS foreground change.
      this.updateActivation()
      this.checkIdle()
      if (!this.paused && !this.idle) this.web.refresh(this.exposed)
      // Suspended/covered guests do not send renderer ticks. Advance only
      // their paused clocks, without asking X for data or waking the page.
      for (const pane of this.panes.values()) {
        if (this.idle || pane.viewer || pane.spec.expanded || !this.visible(pane)) {
          this.refreshTick(pane, 'paused')
        } else if (
          process.platform === 'darwin' &&
          this.win.isVisible() &&
          pane.lifecycle &&
          pane.ready &&
          !pane.view.webContents.isDestroyed()
        ) {
          // WindowServer can expose part of a tile while Chromium still
          // throttles that guest's own timer. Only pulse logically exposed
          // columns; the guest uses its regular refresh checks and budget.
          pane.view.webContents.send('command', 'refresh-pulse')
        }
      }
    }, 1000)
    win.once('closed', () => clearInterval(idleTimer))
    watchCaption(
      win,
      () => (this.paused ? 0 : (this.layout?.top ?? 0)),
      () => !!this.layout?.numbers,
      clearNumbers,
    )
    watchVisibility(
      win,
      (paused, exposed) => {
        const previous = this.exposed
        this.exposed = exposed
        if (paused === this.paused) {
          for (const { clip } of this.panes.values()) {
            if (clip && exposed(clip) !== previous(clip)) {
              this.configure()
              break
            }
          }
          return
        }
        this.paused = paused
        if (paused) {
          this.sequence++
          for (const key of this.pending.keys()) this.cancelReload(key)
        }
        this.configure()
        if (!paused && this.layout)
          void this.sync(this.layout).catch((err) => console.error('Layout:', err.message))
      },
      test,
    )
  }
  private updateActivation() {
    if (this.win.isDestroyed() || this.win.webContents.isDestroyed()) return
    const guarded = guardsPageClicks(this.win)
    if (guarded === this.guarded) return
    this.guarded = guarded
    this.win.webContents.send('signal', { key: '', type: 'guarded', value: guarded ? '1' : '0' } satisfies Signal)
  }
  private activateOnWheel(pane?: Pane) {
    const win = this.win
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
    if (guardsPageClicks(win)) win.focus()
    const wc = pane?.view.webContents
    if (wc && !wc.isDestroyed() && !wc.isFocused()) wc.focus()
    this.updateActivation()
  }
  private pageClick(x: number, y: number, wheel: boolean) {
    if (wheel && !this.layout?.prefs.activateOnScroll) return false
    for (const pane of this.panes.values()) {
      const { spec, host, view } = pane
      if (spec.mode !== 'column' || !spec.box || !host.getVisible()) continue
      const clip = host.getBounds()
      if (x < clip.x || x >= clip.x + clip.width || y < clip.y || y >= clip.y + clip.height) continue
      const wc = view.webContents
      if (wc.isDestroyed()) return false
      if (!wheel && pane.headButtons && !pane.viewer && !spec.expanded) {
        const box = spec.box
        const zoom = wc.getZoomFactor()
        const dx = (x - box.x - box.width / 2) / zoom
        for (const key of pane.headButtons) {
          const up = key === 'u'
          const { size, inset } = headButton(up, zoom)
          const edge = up ? y - box.y : box.y + box.height - y
          if (Math.hypot(dx, edge / zoom - inset - size / 2) < size / 2) return false
        }
      }
      // Let Windows finish activation before restoring keyboard focus. Never
      // replay the click into X, even if the page changes under the pointer.
      setImmediate(() => {
        if (pane.owner !== this || wc.isDestroyed() || !host.getVisible()) return
        wc.focus()
        this.report(pane, 'focus')
      })
      return true
    }
    return this.web.activateAt(x, y)
  }
  guest(e: Electron.IpcMainEvent, type: string, value: string | PostMenuTarget) {
    const pane = this.sessions.owners.get(e.sender.id)
    if (!pane || e.senderFrame !== e.sender.mainFrame || !isXPage(e.sender.getURL())) return
    const key = pane.spec.key
    const staging = this.pending.get(key) === pane
    if (type === 'rendered') {
      if (staging) {
        pane.rendered = value === '1'
        this.finishReload(key)
      } else if (value === '1') this.revealInitial(pane)
      return
    }
    if (type === 'region-requests') {
      if (typeof value === 'string' && value.length <= 8192 && this.canLookupRegions(pane)) {
        try {
          this.sessions.regions.watch(e.sender, pane.spec.profile, JSON.parse(value))
        } catch {}
      }
      return
    }
    // A replacement page can prepare its rows, but cannot act on the current column.
    if (this.panes.get(key) !== pane) return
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
    if (type === 'wheel-focus') {
      // Automatic timeline pulls also use trusted wheel events.
      if (
        this.layout?.prefs.activateOnScroll &&
        pane.spec.mode === 'column' &&
        pane.host.getVisible() &&
        !pane.refresh &&
        !pane.initial &&
        !pane.viewer &&
        !pane.spec.expanded
      ) {
        this.activateOnWheel(pane)
        this.report(pane, 'focus')
      }
      return
    }
    if (['profile-preview', 'profile-follow', 'profile-unfollow'].includes(type) && pane.spec.mode === 'column') {
      if (type === 'profile-preview') this.sessions.previews.cancel(e.sender)
      if (
        value &&
        this.visible(pane) &&
        !this.idle &&
        !pane.viewer &&
        !pane.spec.expanded &&
        !pane.refresh &&
        !pane.initial
      ) {
        if (type === 'profile-preview') this.sessions.previews.show(e.sender, pane.spec.profile, value)
        else this.sessions.previews.act(e.sender, value, type === 'profile-follow' ? 'follow' : 'unfollow')
      } else if (value) e.sender.send('profile-preview', value)
      return
    }
    if (
      type === 'resize-column' &&
      pane.spec.resizeLeft &&
      !pane.spec.expanded &&
      !pane.viewer &&
      /^(?:start|cancel|(?:move|end):-?\d{1,7})$/.test(value)
    )
      this.report(pane, type, value)
    else if (type === 'snooze-change' && pane.spec.snoozedTopics?.length)
      this.sessions.snoozes.recheck(pane.spec.profile)
    else if (type === 'refresh-tick') this.refreshTick(pane, value)
    else if (type === 'head-buttons' && /^u?d?$/.test(value)) pane.headButtons = value
    else if (type === 'heads' && pane.spec.mode === 'column') {
      try {
        const rows = JSON.parse(value)
        if (
          Array.isArray(rows) &&
          rows.length <= 4 &&
          rows.every((row) => typeof row?.id === 'string' && row.id.length <= 64 && Number.isSafeInteger(row.y))
        )
          pane.heads = rows
      } catch {}
    } else if (type === 'notifications-increased' && pane.spec.mode === 'column') {
      const count = Number(value)
      if (!Number.isSafeInteger(count) || count <= 0) return
      // Use the same pause conditions and rate limits as scheduled refreshes.
      // Coalesce identical signals while loading, but keep a later
      // increase for the replacement page if its request already began.
      for (const controller of this.sessions.windows)
        for (const target of controller.panes.values()) {
          if (target.spec.profile !== pane.spec.profile || !watchesUnread(target.spec)) continue
          const next = controller.pending.get(target.spec.key)
          if (!next) target.unreadPending = count
          else if (count !== target.unreadPending) next.unreadPending = count
        }
    } else if (type === 'incremental' || type === 'incremental-dom') {
      if (value === 'home' || value === 'notice' || value === 'capture' || value === 'short' || value === 'tab')
        this.captureTimeline(pane, value, type === 'incremental-dom' ? 'dom' : 'image')
      else if (value === 'image' && pane.refresh?.cover === 'dom' && pane.refresh.phase === 'check')
        void this.captureImage(pane, pane.refresh)
      else if (value === 'ready') this.beginRefresh(pane)
      else if (value === 'filtering' && pane.refresh?.phase === 'settle') pane.refresh.timer.refresh()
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
      pane.editing = value === 'draft' || value === 'dialog' ? value : undefined
      if (pane.editing) this.cancelReload(pane.spec.key)
      this.configure()
    } else if (type === 'auth-options' && pane.spec.mode === 'login') this.report(pane, type, value)
    else if (type === 'identity' && isHandle(value)) this.report(pane, type, value)
    else if (type === 'avatar' && /^\w{1,15} (?:data:image\/png;base64,[A-Za-z0-9+/]+={0,2})?$/.test(value))
      this.sessions.avatar(pane.spec.profile, value)
    else if (type === 'listName' && value && value.length <= 160) {
      const id = listId(e.sender.getURL())
      if (!id) return
      pane.list = { id, name: value }
      this.report(pane, type, JSON.stringify(pane.list))
    } else if (type === 'external' && xUrl(value)) this.openFromPane(pane, xUrl(value))
    else if (type === 'quote-video' && pane.viewer) pane.quoteVideo = value === '1'
    else if (type === 'expand' && pane.spec.mode === 'column') {
      pane.viewer = value === '1'
      pane.quoteVideo = false
      if (pane.viewer) {
        this.stopRefresh(pane)
        this.cancelReload(pane.spec.key)
      }
      this.report(pane, type, value)
    } else if (type === 'prior' || type === 'drop') {
      if (xUrl(value)) this.report(pane, type, xUrl(value))
    } else if (type === 'key' && value === 'reload' && pane.spec.mode !== 'column')
      this.command(pane.spec.key, value)
    else if (['key', 'focus', 'wheel', 'auto'].includes(type)) {
      if (type === 'key' && (value === 'search' || value === 'toolbar')) this.win.webContents.focus()
      this.report(pane, type, value)
    }
  }
  download(e: Electron.IpcMainInvokeEvent, format: string, data: unknown) {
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
  private openFromPane(pane: Pane, url: string) {
    void this.open(url, pane.spec.profile, { type: 'preferred', shift: pane.shift(), tile: pane.spec.key })
  }
  postMenu(target: PostMenuTarget, pane?: Pane, source = pane?.spec.key) {
    if (this.paused) return
    const en = this.layout?.en
    const { text, body, author } = target
    const search = (value: string) => {
      if (!this.win.isDestroyed())
        this.win.webContents.send('signal', {
          key: source || '',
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
    const targets: { label: string; url: string }[] = []
    const web = this.state().prefs.preferredBrowser === 'web'
    const openItem = (raw: unknown, subject?: string) => {
      if (typeof raw !== 'string') return
      const url = webUrl(raw)
      if (!url) return
      const label = subject
        ? en
          ? `Open ${subject} in browser`
          : `${subject}をブラウザで開く`
        : en
          ? 'Search the web'
          : 'Webで検索'
      const split = web && subject
      targets.push({ label: split || label, url: url.href })
      items.push({
        label: split ? (en ? `Open ${subject} in browser tile` : `${subject}をブラウザタイルで開く`) : label,
        click: (_item, _win, event) =>
          void this.open(url.href, pane?.spec.profile, {
            type: split ? 'web' : 'preferred',
            tile: source,
            shift: event?.shiftKey,
          }),
      })
      if (split)
        items.push({
          label: en ? `Open ${subject} in external browser` : `${subject}を外部ブラウザで開く`,
          click: () => void this.open(url.href, pane?.spec.profile, { type: 'external' }),
        })
    }
    if (hasText) {
      items.push({ label: en ? 'Search X' : 'Xで検索', click: () => search(text) })
      const url = new URL('https://www.google.com/search')
      url.searchParams.set('q', text)
      openItem(url.href)
    }
    if (typeof author === 'string' && isHandle(author))
      items.push({
        label: en ? 'Search @' + author : '@' + author + ' を検索',
        click: () => search('@' + author),
      })
    if (typeof target.post === 'string' && target.post.length <= 8192)
      openItem(postUrl(target.post), en ? 'post' : 'ポスト')
    if (target.link && target.link.length <= 8192) openItem(target.link, en ? 'link' : 'リンク')
    if (target.image && target.image.length <= 8192) openItem(target.image, en ? 'image' : '画像')
    if (targets.length) {
      items.push({ type: 'separator' })
      const destinationItem = (label: string, destination: LinkDestination): MenuItemConstructorOptions => {
        const open = (url: string) => {
          this.clearMenuGuard?.()
          void this.open(url, pane?.spec.profile, destination)
        }
        return targets.length === 1
          ? { label, click: () => open(targets[0].url) }
          : { label, submenu: targets.map(({ label, url }) => ({ label, click: () => open(url) })) }
      }
      items.push(
        destinationItem(en ? 'Open in a new tile' : '新しいタイルで開く', { type: 'adjacent', tile: source }),
      )
      for (const deck of this.state().decks) {
        const name = (deck.title || (en ? 'Main deck' : 'メインデッキ')).replaceAll('&', '&&')
        items.push(destinationItem(en ? `Open in ${name}` : `${name}に開く`, { type: 'deck', id: deck.id }))
      }
    }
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
    const owner = this.win
    menu.once('menu-will-show', () => this.guardMenuDismissal(menu, owner))
    // The native popup takes pointer events away from the title bar and the column.
    const setOpen = (open: boolean) => {
      if (owner.isDestroyed()) return
      owner.webContents.send('signal', { key: '', type: 'post-menu', value: open ? '1' : '0' } satisfies Signal)
      if (pane && !pane.view.webContents.isDestroyed())
        pane.view.webContents.send('command', open ? 'menu-open' : 'menu-close')
    }
    menu.once('menu-will-show', () => setOpen(true))
    menu.once('menu-will-close', () => setOpen(false))
    menu.popup({ window: owner })
  }
  private report(p: Pane, type: string, value = '') {
    if (
      this.layout &&
      !this.win.isDestroyed() &&
      !this.win.webContents.isDestroyed() &&
      this.panes.get(p.spec.key) === p
    )
      this.win.webContents.send('signal', {
        key: p.spec.key,
        type,
        value,
        profile: p.spec.profile,
      } satisfies Signal)
  }
  completed(pane: Pane, request: number) {
    if (pane.refresh?.phase === 'waiting' && pane.refresh.request === request) this.stopRefresh(pane, false)
  }
  beforeRequest(source: Pane, requestId: number, operation?: string, detail = false) {
    // Recheck before rejecting a request triggered by the first user
    // input after a pause. Keep sign-in, dialogs and manual loads usable.
    const column = source.spec.mode === 'column' && source.ready
    if (column && this.idle) this.checkIdle()
    if (this.paused || (this.idle && column)) return true
    if (source.viewer || source.spec.expanded) return !(source.viewer && source.quoteVideo && detail)
    if (operation && this.panes.get(source.spec.key) === source) {
      // An empty response is still a successful attempt. Count only the
      // expected operation in this exact column, never a sibling's traffic.
      if (
        source.operation === operation ||
        (defaultOperation(source.spec.url) === 'HomeTimeline' && /^Home(?:Latest)?Timeline$/.test(operation))
      ) {
        source.missedUpdates = 0
        // Wait for the actual response, which can outlast the wheel gesture.
        // Bound the wait so an interrupted connection cannot trap the cover.
        const refresh = source.refresh
        if (refresh && (refresh.phase === 'click' || refresh.phase === 'up')) {
          clearTimeout(refresh.timer)
          refresh.phase = 'waiting'
          refresh.request = requestId
          refresh.timer = setTimeout(() => this.stopRefresh(source, false), 18000)
        }
      }
    }
    return false
  }
  demand(profile: string, operation?: string) {
    let demand = 0
    for (const other of this.panes.values()) {
      if (other.spec.profile === profile && other.operation === operation) demand += other.clock.demand
    }
    return demand
  }
  collectTopics(topics: Map<string, Topic[]>, visible: Set<string>) {
    for (const p of this.panes.values()) {
      const { spec } = p
      if (spec.mode !== 'column' || !spec.snoozedTopics?.length || new URL(spec.url).pathname !== '/home') continue
      topics.set(spec.profile, spec.snoozedTopics)
      if (
        !this.idle &&
        p.ready &&
        !p.failed &&
        !p.viewer &&
        !spec.expanded &&
        this.visible(p) &&
        atBase(p.view.webContents.getURL(), spec.url)
      )
        visible.add(spec.profile)
    }
  }
  private revealInitial(pane: Pane) {
    if (!pane.initial || this.panes.get(pane.spec.key) !== pane) return
    clearTimeout(pane.initialTimer)
    pane.initial = false
    this.position(pane)
    this.configure()
  }
  private create(spec: Mount, current?: Pane) {
    const page = spec.mode === 'column' || spec.mode === 'search'
    const view = new WebContentsView({
      webPreferences: {
        session: this.sessions.sessionFor(spec.profile),
        // Chromium can remember a different x.com zoom in each account's partition.
        zoomMode: page ? 'isolated' : 'default',
        zoomFactor: page ? (this.layout?.prefs.pageZoom ?? 100) / 100 : 1,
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
      shift: trackShift(wc),
      owner: this,
      spec,
      host,
      view,
      lifecycle: spec.mode === 'column' ? new TileLifecycle(wc) : undefined,
      failed: false,
      ready: false,
      composerSeen: false,
      // Only an author's region needs another page. X can defer mounting
      // Home indefinitely if we park its viewport while looking for ads.
      initial: !current && spec.mode === 'column' && filtersBy(spec.display.filter, 'regions'),
      operation: defaultOperation(spec.url, spec.display.homeTab),
      missedUpdates: 0,
      clock: new RefreshClock(),
    }
    const { owners } = this.sessions
    const id = wc.id
    owners.set(id, pane)
    wc.once('destroyed', () => owners.delete(id))
    if (current) {
      this.pending.set(spec.key, pane)
      wc.setBackgroundThrottling(false)
      this.position(pane)
    } else this.panes.set(spec.key, pane)
    const fail = Views.observe(pane)
    const load = async () => {
      if (wc.isDestroyed()) return
      try {
        if (current) pane.timeout = setTimeout(() => this.cancelReload(spec.key, true), 45000)
        const history = current?.view.webContents.navigationHistory
        if (history && history.length() > 1)
          await wc.navigationHistory.restore({ entries: history.getAllEntries(), index: history.getActiveIndex() })
        else if (current)
          await wc.loadURL(current.view.webContents.getURL(), { extraHeaders: 'Cache-Control: no-cache\r\n' })
        else await wc.loadURL(spec.url)
      } catch (error) {
        const err = error as NodeJS.ErrnoException
        if (!wc.isDestroyed() && err.code !== 'ERR_ABORTED') fail(err.code || err.message)
      }
    }
    if (spec.mode === 'column') this.sessions.loads.enqueue(pane, load)
    else void load()
    return pane
  }
  private watchInitial(pane: Pane) {
    if (pane.initial && !pane.initialTimer) pane.initialTimer = setTimeout(() => this.revealInitial(pane), 15000)
  }
  // Register once for the life of the WebContents. All events follow its
  // current owner, never the BrowserWindow that first loaded the page.
  private static observe(pane: Pane) {
    const { spec, host } = pane
    const wc = pane.view.webContents
    const fail = (msg: string) => {
      const owner = pane.owner
      if (!owner) {
        pane.failed = true
        return
      }
      if (owner.pending.get(spec.key) === pane) return owner.cancelReload(spec.key, true)
      if (owner.panes.get(spec.key) !== pane) return
      pane.failed = true
      owner.uncover(pane)
      pane.editing = undefined
      host.setVisible(false)
      owner.report(pane, 'error', msg)
      owner.configure()
    }
    wc.setWindowOpenHandler(({ url }) => {
      if (webUrl(url)) pane.owner?.openFromPane(pane, url)
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e, url) => {
      if (isXPage(url)) return
      e.preventDefault()
      if (webUrl(url)) pane.owner?.openFromPane(pane, url)
    })
    wc.on('will-redirect', (e, url, _inPlace, main) => {
      if (main && !isXPage(url)) {
        e.preventDefault()
        fail('External redirect')
      }
    })
    wc.on('before-input-event', (_, input) => {
      if (input.key === 'Control' && !input.isAutoRepeat)
        pane.owner?.report(pane, 'tile-numbers', input.type === 'keyUp' ? '0' : '1')
    })
    wc.on('focus', () => pane.owner?.report(pane, 'focus'))
    // X is a separate native view. Its DOM can miss pointer events while it is
    // rendering, navigating or swapping after a reload. Observe the mouse first.
    let fullscreen = false
    if (spec.mode === 'column') {
      let previous = ''
      let lastSent = 0
      wc.on('before-mouse-event', (_, { type, x, y, modifiers }) => {
        const box = pane.spec.box
        if (!pane.owner || !box || !host.getVisible() || pane.viewer || pane.spec.expanded || fullscreen) return
        if (type === 'mouseLeave') {
          previous = ''
          pane.nativeHover = false
          pane.owner?.finishReload(spec.key)
          pane.owner?.report(pane, 'edge', 'leave')
          return
        }
        if (type === 'mouseDown') pane.owner.report(pane, 'edge', 'leave')
        if (type !== 'mouseMove' || modifiers?.some((m) => m.toLowerCase().endsWith('buttondown'))) return
        if (pane.refresh) pane.owner?.stopRefresh(pane)
        // Clipping a native view under a title or scrollbar can itself send a
        // move. Only the exposed part of the timeline owns pointer movement.
        if (box.clip && (box.y + y < box.clip.y || box.y + y >= box.clip.y + box.clip.height)) return
        if (pane.owner?.pending.has(spec.key)) pane.nativeHover = true
        // The lower button already clears the scrollbar. Keep the full bottom edge available.
        const nearJump =
          y < 30 && pane.headButtons?.includes('u') && nearHeadButton(x, box.width, wc.getZoomFactor())
        const edge =
          y < 30 && !nearJump
            ? 'title:' + Math.round(x / 4) * 4
            : y >= box.height - 18 && box.y + y >= pane.owner.win.getContentSize()[1] - 18
              ? 'bottom'
              : 'body'
        const now = Date.now()
        if (edge === previous && now - lastSent < 150) return
        previous = edge
        lastSent = now
        pane.owner?.report(pane, 'edge', edge)
      })
    }
    wc.on('did-start-loading', () => pane.owner?.report(pane, 'loading', '1'))
    wc.on('did-stop-loading', () => {
      pane.owner?.report(pane, 'loading', '0')
      if (pane.owner?.pending.get(spec.key) === pane) pane.owner?.finishReload(spec.key)
    })
    wc.on('did-start-navigation', (_e, url, inPlace, main) => {
      if (main && pane.owner?.panes.get(spec.key) === pane) pane.owner?.cancelReload(spec.key)
      if (main && pane.refresh && !(inPlace && atBase(url, pane.spec.url))) {
        if (inPlace) pane.owner?.stopRefresh(pane)
        else pane.owner?.uncover(pane)
      }
      if (main && !inPlace) {
        pane.owner?.sessions.previews.cancel(wc)
        pane.headButtons = ''
        if (pane.viewer) pane.owner?.report(pane, 'expand', '0')
        pane.viewer = false
        pane.rendered = false
        pane.ready = false
        pane.editing = undefined
        pane.owner?.configure()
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
      // The viewer owns the temporary X detail route and closes it on exit.
      if (!pane.viewer) pane.owner?.report(pane, 'location', current)
      if (spec.mode === 'compose') {
        if (/^\/compose\/(post|tweet)/.test(path)) pane.composerSeen = true
        else if (pane.composerSeen && !/^\/i\/flow\//.test(path)) {
          pane.composerSeen = false
          if (pane.spec.box) pane.owner?.report(pane, 'close')
        }
      }
      pane.previous = undefined
      pane.owner?.configure()
    }
    wc.on('did-navigate', (_e, _url, status) => {
      if (pane.owner?.pending.get(spec.key) === pane && status >= 400) return fail('HTTP ' + status)
      location()
    })
    wc.on('did-navigate-in-page', (_e, _u, main) => {
      if (main) location()
    })
    wc.on('dom-ready', () => {
      if (pane.owner && spec.mode === 'column') activateOnFirstClick(pane.owner.win)
      if (!isXPage(wc.getURL())) return
      pane.ready = true
      pane.failed = false
      if (pane.heads) wc.send('heads', pane.heads)
      // A delayed About lookup must not hide X's own retry or sign-in UI.
      // The guest keeps filtering and marks unresolved authors as pending.
      pane.owner?.watchInitial(pane)
      pane.previous = undefined
      pane.owner?.report(pane, 'error', '')
      pane.owner?.position(pane)
      pane.owner?.configure()
    })
    wc.on('enter-html-full-screen', () => {
      fullscreen = true
      if (pane.owner?.layout?.prefs.mediaViewer) pane.owner?.report(pane, 'expand', '1')
    })
    wc.on('leave-html-full-screen', () => {
      fullscreen = false
      if (!pane.viewer) pane.owner?.report(pane, 'expand', '0')
    })
    return fail
  }
  private visible(p: Pane) {
    return !this.paused && !!p.clip && p.host.getVisible() && this.exposed(p.clip)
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
  private available(p: Pane) {
    return (
      !this.idle &&
      !this.busy() &&
      !this.pending.has(p.spec.key) &&
      !this.sessions.loads.isWaiting(p) &&
      !p.pointed &&
      !p.viewer &&
      !p.spec.expanded &&
      this.visible(p)
    )
  }
  private refreshTick(p: Pane, state: string) {
    if (!this.layout || p.spec.mode !== 'column' || !p.ready || p.failed || p.refresh) return
    const wc = p.view.webContents
    const { timer, command } = tickRefresh(p, {
      state,
      available:
        this.layout.prefs.rateReservePercent !== 100 && this.available(p) && atBase(wc.getURL(), p.spec.url),
      sender: wc.id,
      now: Date.now(),
      limits: this.sessions.limits,
      readActiveDemand: () => this.sessions.demand(p.spec.profile, p.operation),
    })
    if (timer) this.reportTimer(p, timer)
    if (!command) return
    if (command === 'reload') return this.command(p.spec.key, command)
    // A navigation can discard the command before the guest acknowledges it.
    p.timeout = setTimeout(() => this.finishClock(p), 5000)
    wc.send('command', command)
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
      !this.sessions.limits.exhausted(spec.profile + '/' + p.operation, Date.now()) &&
      this.panes.get(spec.key) === p &&
      !p.failed &&
      p.ready &&
      this.available(p) &&
      !wc.isDestroyed() &&
      !wc.isLoadingMainFrame() &&
      atBase(wc.getURL(), spec.url)
    )
  }
  // Start every automatic action, including Home and the new-post banner,
  // only after the renderer has painted the previous frame.
  private captureTimeline(p: Pane, method: RefreshMethod | 'short', cover: 'dom' | 'image') {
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
    p.refresh = { method, cover, phase: 'check', timer: setTimeout(() => this.stopRefresh(p), 5000) }
    const wc = p.view.webContents
    // Quartz can expose a strip while Chromium still considers the guest
    // backgrounded. Its pre-refresh paint must finish before beginRefresh;
    // suspend throttling for this approved refresh, not for covered tiles.
    if (process.platform === 'darwin') wc.setBackgroundThrottling(false)
    if (cover === 'image') void this.captureImage(p, p.refresh)
    else wc.send('command', method === 'capture' ? 'dom-wheel-check' : 'dom-refresh-check')
  }
  private async captureImage(p: Pane, refresh: NonNullable<Pane['refresh']>) {
    refresh.cover = 'image'
    refresh.phase = 'capture'
    const wc = p.view.webContents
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
    // A macOS guest may have switched from DOM to image cover just as it
    // became occluded. Clear its refresh origin even on the watchdog path.
    if ((p.refresh.cover === 'dom' || process.platform === 'darwin') && !p.view.webContents.isDestroyed())
      p.view.webContents.send('command', 'refresh-uncover')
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
    // Only transfer at the actual handoff. A failed or cancelled reload
    // must never advance the list of previously visible timeline starts.
    if (old.heads) {
      next.heads = old.heads
      next.view.webContents.send('heads', old.heads)
    }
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
  private canLookupRegions(p: Pane) {
    const { mode, display, expanded, key } = p.spec
    const visible = this.panes.get(key)
    return (
      mode === 'column' &&
      (showsRegions(display.filter) || filtersBy(display.filter, 'regions')) &&
      !this.idle &&
      !!visible &&
      this.visible(visible) &&
      !visible.viewer &&
      !p.viewer &&
      !expanded &&
      !p.failed &&
      (visible === p || (this.pending.get(key) === p && filtersBy(display.filter, 'regions')))
    )
  }
  private configure() {
    if (!this.layout) return
    const { prefs } = this.layout
    const paused = this.busy()
    this.sessions.updateSnoozes()

    for (const p of [...this.panes.values(), ...this.pending.values()]) {
      if (p.view.webContents.isDestroyed()) continue
      const staging = this.pending.get(p.spec.key) === p
      const visible = this.visible(p)
      p.lifecycle?.setHidden(!visible && !staging && p.ready && !p.failed && !p.initial && p.editing !== 'draft')
      if (!p.ready) continue
      if (p.refresh && !this.canRefresh(p)) this.stopRefresh(p)
      if (this.idle || p.viewer || p.spec.expanded || !visible || !p.spec.display.refreshSeconds) p.clock.pause()
      const { box, tileNumber, ...spec } = p.spec
      // Ctrl must not reapply page styles or reset timeline observers.
      if (tileNumber !== p.tileNumber || (!p.previous && tileNumber)) {
        p.tileNumber = tileNumber
        p.view.webContents.send('tile-number', tileNumber)
      }
      const lookupRegions = this.canLookupRegions(p)
      if (this.idle || !visible || p.viewer || spec.expanded) this.sessions.previews.cancel(p.view.webContents)
      if (!lookupRegions) this.sessions.regions.unwatch(p.view.webContents)
      const config = guestConfig(spec, this.layout, {
        lookupRegions,
        busy: paused || this.pending.has(spec.key),
        paused: this.idle || this.paused,
        visible,
        initial: !!p.initial,
        staging,
      })
      const encoded = JSON.stringify(config)
      if (p.previous !== encoded) {
        p.previous = encoded
        if (spec.mode === 'column' || spec.mode === 'search') {
          const zoom = (prefs.pageZoom ?? 100) / 100
          if (Math.abs(p.view.webContents.getZoomFactor() - zoom) > 0.001) p.view.webContents.setZoomFactor(zoom)
        }
        p.view.webContents.send('config', config)
      }
    }
  }
  private position(p: Pane) {
    p.clip = undefined
    const b = p.spec.box
    if (!b || !this.layout || p.failed || this.win.isDestroyed()) {
      p.host.setVisible(false)
      return
    }
    // Only clip the host. X keeps its viewport and scroll position as overlays come and go.
    const edge = p.spec.mode === 'column' || p.spec.key === 'quick' ? this.layout.left : 0
    const clip = clipView(b, edge, this.win.getContentSize())
    if (!clip) {
      p.host.setVisible(false)
      return
    }
    // Preserve X's viewport and visibility while the shell shows the captured frame.
    const parked = p.initial || (p.refresh?.cover === 'image' && !['capture', 'check'].includes(p.refresh.phase))
    p.clip = clip
    p.host.setBounds(parked ? { ...clip, x: -clip.width } : clip)
    p.view.setBounds({ x: b.x - clip.x, y: b.y - clip.y, width: b.width, height: b.height })
    p.host.setVisible(this.panes.get(p.spec.key) === p)
  }
  *timelinePanes() {
    for (const spec of this.layout?.mounts ?? []) {
      if (spec.mode !== 'column') continue
      const pane = this.pending.get(spec.key) ?? this.panes.get(spec.key)
      if (pane) yield pane
    }
  }
  transfer(key: string, target: Views) {
    const pane = this.panes.get(key)
    if (pane) {
      this.cancelReload(key)
      if (pane.refresh) {
        this.stopRefresh(pane)
        if (pane.refresh) this.uncover(pane)
      }
      if (pane.clock.refreshing) this.finishClock(pane)
      this.panes.delete(key)
      pane.host.setVisible(false)
      pane.clip = undefined
      pane.spec = { ...pane.spec, box: null, expanded: false }
      pane.pointed = pane.nativeHover = false
      this.detach(pane)
      target.attach(pane)
      this.configure()
    } else if (!this.web.transfer(key, target.web)) return
    ++this.sequence
    ++target.sequence
    this.arriving.delete(key)
    target.arriving.add(key)
  }
  async sync(data: ViewLayout) {
    // A layout sent before the drop must not dispose a newly attached page.
    for (const key of this.arriving) {
      if (data.mounts.some((m) => m.key === key)) continue
      if (
        this.state()
          .decks.find((d) => d.id === data.deck)
          ?.columns.some((c) => c.id === key)
      )
        return
    }
    if (this.guarded === undefined) this.updateActivation()
    const ticket = ++this.sequence
    const idleChanged = this.layout?.prefs.idleMinutes !== data.prefs.idleMinutes
    this.layout = data
    if (idleChanged) this.checkIdle()
    if (this.paused) return
    const mounts = data.mounts.filter((m) => m.mode !== 'web' && validId(m.profile) && isXPage(m.url))
    const [web] = await Promise.all([
      data.mounts.some((m) => m.mode === 'web' && m.url) ? this.prepareWeb() : undefined,
      ...mounts.map((m) => this.sessions.prepare(m.profile, m.mode === 'login')),
    ])
    if (ticket !== this.sequence || this.win.isDestroyed()) return
    this.web.sync(data, this.arriving, web)
    for (const [key, p] of this.panes) {
      if (!mounts.some((m) => key === m.key && p.spec.url === m.url && p.spec.profile === m.profile))
        this.remove(key)
    }
    for (const spec of mounts) {
      const existing = this.panes.get(spec.key)
      const pane = existing ?? this.restore(data.deck, spec) ?? this.create(spec)
      if (existing && this.arriving.has(spec.key)) this.reportPage(pane)
      const show = !pane.spec.box && !!spec.box
      if (pane.spec.display.homeTab !== spec.display.homeTab && kindOf(spec.url) === 'home') {
        pane.heads = undefined
        this.cancelReload(spec.key)
        if (pane.refresh) this.stopRefresh(pane)
        pane.operation = defaultOperation(spec.url, spec.display.homeTab)
      }
      if (pane.refresh && (pane.spec.box?.width !== spec.box?.width || pane.spec.box?.height !== spec.box?.height))
        this.stopRefresh(pane)
      if (pane.spec.display.refreshSeconds !== spec.display.refreshSeconds) {
        pane.clock = new RefreshClock()
        pane.lastTimer = undefined
      }
      pane.spec = spec
      if (pane.initial && !filtersBy(spec.display.filter, 'regions')) this.revealInitial(pane)
      if (spec.expanded) this.cancelReload(spec.key)
      this.position(pane)
      const next = this.pending.get(spec.key)
      if (next) {
        next.spec = spec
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
    this.arriving.clear()
    this.configure()
    return true
  }
  private restore(deck: string, spec: Mount) {
    if (spec.mode !== 'column') return
    const pane = this.sessions.take(deck, spec)
    if (!pane) return
    this.attach(pane)
    this.reportPage(pane)
    const timer = pane.clock.resume(Date.now())
    if (timer) this.reportTimer(pane, timer)
    return pane
  }
  private attach(pane: Pane) {
    pane.owner = this
    pane.previous = undefined
    pane.lastTimer = undefined
    this.panes.set(pane.spec.key, pane)
    this.win.contentView.addChildView(pane.host)
    activateOnFirstClick(this.win)
    if (pane.ready) this.watchInitial(pane)
  }
  private reportPage(pane: Pane) {
    const wc = pane.view.webContents
    this.report(pane, 'location', wc.getURL())
    if (pane.list) this.report(pane, 'listName', JSON.stringify(pane.list))
    this.report(pane, 'loading', wc.isLoading() ? '1' : '0')
  }
  private remove(key: string) {
    this.cancelReload(key)
    const p = this.panes.get(key)!
    this.panes.delete(key)
    this.dispose(p)
  }
  private detach(p: Pane) {
    this.sessions.previews.cancel(p.view.webContents)
    this.sessions.regions.unwatch(p.view.webContents)
    clearTimeout(p.initialTimer)
    p.initialTimer = undefined
    clearTimeout(p.timeout)
    clearTimeout(p.swap)
    clearTimeout(p.refresh?.timer)
    p.refresh = undefined
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(p.host)
  }
  private dispose(p: Pane) {
    this.sessions.loads.cancel(p)
    this.detach(p)
    this.sessions.close(p)
  }
  clear(closingDeck?: string) {
    this.clearMenuGuard?.()
    this.arriving.clear()
    this.web.clear()
    ++this.sequence
    if (closingDeck && this.layout?.deck === closingDeck && !this.win.isDestroyed()) {
      this.paused = true
      const now = Date.now()
      const keep = new Map<Pane, number>()
      for (const p of this.panes.values()) {
        const { spec } = p
        if (
          spec.mode !== 'column' ||
          this.sessions.loads.isWaiting(p) ||
          watchesUnread(spec) ||
          p.failed ||
          p.refresh ||
          p.view.webContents.isDestroyed()
        )
          continue
        const expires = p.clock.park(spec.display.refreshSeconds, now)
        if (expires <= now) continue
        p.host.setVisible(false)
        p.clip = undefined
        p.spec = { ...spec, box: null, expanded: false }
        p.pointed = p.nativeHover = p.viewer = p.quoteVideo = false
        keep.set(p, expires)
      }
      // Tell the guests to stop before disconnecting their shell. Never
      // re-position a captured frame after its layout has been discarded.
      this.configure()
      for (const [p, expires] of keep) {
        this.cancelReload(p.spec.key)
        this.panes.delete(p.spec.key)
        this.detach(p)
        this.sessions.park(closingDeck, p, expires)
      }
    }
    this.layout = undefined
    for (const key of this.panes.keys()) this.remove(key)
    this.sessions.updateSnoozes()
  }
  forget(id: string) {
    ++this.sequence
    for (const [key, p] of this.panes) if (p.spec.profile === id) this.remove(key)
    this.configure()
  }
  command(key: string, action: string) {
    if (this.paused && action !== 'header-leave') return
    if (action === 'wheel-focus') {
      if (this.layout?.prefs.activateOnScroll) this.activateOnWheel()
      return
    }
    if (this.web.command(key, action)) return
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
      if (pane.viewer || pane.spec.expanded || this.sessions.loads.isWaiting(pane)) return
      this.report(pane, 'error', '')
      if (pane.failed || action === 'base') {
        this.cancelReload(key)
        pane.failed = false
        const load = () => wc.loadURL(pane.spec.url).catch(() => {})
        if (pane.spec.mode === 'column') this.sessions.loads.enqueue(pane, load)
        else void load()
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
  webContentsForTile(key: string) {
    return this.web.contents(key)
  }
  navigateWeb(key: string, url: string) {
    this.web.navigate(key, url)
  }
}
