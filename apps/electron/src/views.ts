import { tickRefresh, type RefreshTarget } from '@timelinedeck/core/auto-refresh'
import { guestConfig, isXPage, watchesUnread, type ViewLayout } from '@timelinedeck/core/layout'
import {
  BrowserWindow,
  clipboard,
  ClipboardItem,
  ipcMain,
  Menu,
  powerMonitor,
  session,
  View,
  webContents,
  WebContentsView,
  nativeImage,
  type Session,
  type WebContents,
} from 'electron'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import {
  atBase,
  columnUrl,
  followsTimeline,
  kindOf,
  type PostMenuTarget,
  listId,
  validId,
  webUrl,
  type Box,
  type Language,
  type Mount,
  type Signal,
  type State,
  type Topic,
} from '@timelinedeck/core/model'
import type { LinkDestination } from '@timelinedeck/core/workspace'
import { postMenu, type MenuAction, type MenuItem } from '@timelinedeck/core/menus'
import { maxMediaBytes } from '@timelinedeck/core/media'
import { fetchBytes } from '@timelinedeck/platform/archive'
import { menuTemplate, trackEditMenu } from './menus'
import { filtersBy, showsRegions } from '@timelinedeck/core/filters'
import {
  defaultOperation,
  RateLimits,
  readLimit,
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
import { activateOnFirstClick, fullscreenKey, isBackgroundDeck, watchCaption } from './windows'
import { headButton, nearHeadButton, type Head } from '@timelinedeck/core/timeline-heads'
import { trackShift, WebTiles } from './web-tiles'
import { installToolbar } from './toolbar'
import { handleDownload, isWebTile } from './downloads'
import { linguistId, translationFor, type Translation } from './linguist'
import { clipView } from './view-bounds'
import { isMac } from '@timelinedeck/platform/native'
import { parseGuestSignal } from '@timelinedeck/core/guest-signals'
import {
  adoptsOperation,
  countsForColumn,
  holdsTimelineRequest,
  timelineRequest,
  type TimelineRequest,
} from '@timelinedeck/core/traffic'
import { TileRefresh, type RefreshMethod, type TileQuirks, type TilePort } from '@timelinedeck/core/tile-refresh'

import { SharedPage, groupId, sharedGroups, matchGroups, tileIdentity, type SharedTransfer } from './shared-page'
import { SerialReads } from './shared-traffic'

type MenuPane = { spec: Pick<Mount, 'key' | 'profile'>; view: WebContentsView }

type Pane = Omit<RefreshTarget, 'missedUpdates'> & {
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
  refresher: TileRefresh
}
// WindowServer can expose part of a tile while Chromium still throttles it.
const tileQuirks: TileQuirks = {
  unthrottleBeforeCheck: isMac,
  alwaysUncoverGuest: isMac,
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
  readonly shared = new Map<number, SharedPage>()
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
    private language: () => Language,
  ) {
    this.loads = new TimelineLoads(function* () {
      for (const views of loadOrder()) yield* views.timelinePanes()
    })
    ipcMain.on('guest', (event, type, value) => this.owners.get(event.sender.id)?.owner?.guest(event, type, value))
    ipcMain.on('shared-input', (event, index, type, value) => {
      if (event.senderFrame === event.sender.mainFrame && isXPage(event.sender.getURL()))
        this.shared.get(event.sender.id)?.input(index, type, value)
    })
    ipcMain.handle(
      'shared-quote',
      (event) =>
        event.senderFrame === event.sender.mainFrame &&
        isXPage(event.sender.getURL()) &&
        this.shared.get(event.sender.id)?.prepareQuote(),
    )
    ipcMain.handle(
      'save-media',
      (event, format, data) =>
        this.shared.get(event.sender.id)?.download(event, format, data) ??
        this.owners.get(event.sender.id)?.owner?.download(event, format, data) ??
        'error',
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
      ses.setPermissionRequestHandler((wc, permission, cb) => cb(permission === 'fullscreen' && !isWebTile(wc)))
      ses.setPermissionCheckHandler((wc, permission) => permission === 'fullscreen' && !isWebTile(wc))
      installToolbar(ses)
      const filter = { urls: ['https://*.x.com/*', 'https://*.twitter.com/*'] }
      const finish = (details: { id: number; url: string }) => {
        const operation = timelineOperation(new URL(details.url).pathname)
        if (operation) this.limits.end(profile + '/' + operation, details.id)
        return operation
      }
      const reads = new SerialReads()
      const completed = (details: { id: number; webContentsId?: number; url: string; statusCode?: number }) => {
        this.shared.get(details.webContentsId ?? -1)?.complete(details)
        reads.finish(details.id)
        const pane = this.owners.get(details.webContentsId ?? -1)
        pane?.owner?.completed(pane, details.id)
      }
      ses.webRequest.onCompleted(filter, completed)
      ses.webRequest.onErrorOccurred(filter, (details) => {
        finish(details)
        completed(details)
      })
      ses.webRequest.onBeforeRedirect(filter, (d) => {
        finish(d)
        completed(d)
      })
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
          if (adoptsOperation(source.spec.url, operation)) source.operation = operation
        }
        const now = Date.now()
        const key = profile + '/' + operation
        const limit = readLimit(details.responseHeaders, details.statusCode, now)
        const changed = this.limits.record(key, details.webContentsId, limit, now)
        if (changed) this.limitsChanged()
      })
      // X also polls independently of our own timers. Leave writes and sign-in alone.
      ses.webRequest.onBeforeRequest(filter, (request, respond) => {
        if (this.previews.limited(request)) return respond({ cancel: true })
        const pane = this.owners.get(request.webContentsId ?? -1)
        const shared = this.shared.get(request.webContentsId ?? -1)
        if (shared && request.url.endsWith('/last_seen_cursor.json')) {
          void shared.read(request.url).then(
            (ok) => respond({ cancel: !ok }),
            () => respond({ cancel: true }),
          )
          return
        }
        if (shared && reads.follow(request, respond)) return
        const timeline = timelineRequest(request.url, request.method)
        if (!timeline) return respond({ cancel: false })
        const { operation } = timeline
        if (shared || (!timeline.detail && pane?.owner?.serial())) {
          shared?.begin(request.id)
          reads.enqueue(
            request,
            async () => {
              if (shared && !(await shared.prepare(request))) return false
              if (
                pane &&
                (!pane.owner ||
                  pane.view.webContents.isDestroyed() ||
                  pane.owner.beforeRequest(pane, request.id, timeline))
              )
                return false
              if (operation) this.limits.begin(profile + '/' + operation, request.id, request.webContentsId)
              return true
            },
            (result) => {
              if (result.cancel) shared?.complete(request)
              respond(result)
            },
          )
          return
        }
        // Columns can share an account/session. Stop only the originating timeline.
        // A quoted preview can require X's post-detail player. Keep the
        // originating timeline paused even while X resolves that post.
        const cancel = pane ? !pane.owner || pane.owner.beforeRequest(pane, request.id, timeline) : false
        if (!cancel && operation) {
          this.limits.begin(profile + '/' + operation, request.id, request.webContentsId)
        }
        respond({ cancel })
      })
      ses.on('will-download', (event, item, wc) => handleDownload(event, item, wc, this.language()))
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
  private groups = new Map<string, SharedPage>()
  private failedGroups = new Map<string, Map<string, string>>()
  // Tiles X showed as empty stay out of the shared pages, with any search edited in the header.
  private emptyTiles = new Map<string, { key: string; url?: string }>()
  private released = new Map<string, SharedTransfer>()
  serial() {
    return !!this.layout?.prefs.sharedSpa
  }
  private panes = new Map<string, Pane>()
  private arriving = new Set<string>()
  // Tiles whose page waits for the tile to scroll into view.
  private deferred = new Set<string>()
  private pending = new Map<string, Pane>()
  private layout?: ViewLayout
  private sequence = 0
  private paused = false
  private exposed: (box: Box) => boolean = () => true
  private readonly shouldActivate: (box: Box) => boolean = () => false
  private idle = false
  private guarded: boolean | undefined = false

  constructor(
    private win: BrowserWindow,
    private sessions: ViewSessions,
    private open: (url: string, profile?: string, destination?: LinkDestination) => Promise<boolean>,
    private state: () => State,
    private deckId: () => string,
    private prepareWeb: () => Promise<Electron.Session>,
    private saveMedia: (format: string, data: unknown) => Promise<string>,
    test = false,
    private readonly toggleFullscreen?: () => void,
  ) {
    this.web = new WebTiles(
      win,
      open,
      async (target, key, point) => {
        const tab = this.web.contents(key)
        if (!tab || tab.isDestroyed()) return
        const url = tab.getURL()
        const translation =
          tab.session.extensions.getExtension(linguistId) && webUrl(url) ? await translationFor(tab) : undefined
        if (!tab.isDestroyed() && tab.getURL() === url && this.web.contents(key) === tab)
          this.showPostMenu(target, undefined, key, translation, point)
      },
      () => !!this.layout?.en,
      (event, input) => this.fullscreenKey(event, input),
    )
    this.sessions.windows.add(this)
    win.once('closed', () => {
      this.sessions.windows.delete(this)
      this.clear()
    })
    if (!toggleFullscreen) return
    const clearNumbers = () => {
      if (!win.isDestroyed() && !win.webContents.isDestroyed())
        win.webContents.send('signal', { type: 'tile-numbers', key: '', value: '0' } satisfies Signal)
    }
    win.on('blur', clearNumbers)
    activateOnFirstClick(win, (x, y, wheel) => this.pageClick(x, y, wheel))
    win.webContents.on('dom-ready', () => {
      this.deferred.clear()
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
      const timers: Signal[] = []
      for (const pane of this.panes.values()) {
        if (this.idle || pane.viewer || pane.spec.expanded || !this.visible(pane)) {
          this.refreshTick(pane, 'paused', timers)
        } else if (
          isMac &&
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
      if (timers.length) win.webContents.send('signal', timers)
    }, 1000)
    win.once('closed', () => clearInterval(idleTimer))
    watchCaption(
      win,
      () => (this.paused ? 0 : (this.layout?.top ?? 0)),
      () => this.layout?.left ?? 0,
      () => !!this.layout?.numbers,
      clearNumbers,
    )
    this.shouldActivate = watchVisibility(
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
    const guarded = isBackgroundDeck(this.win)
    if (guarded === this.guarded) return
    this.guarded = guarded
    this.win.webContents.send('signal', { key: '', type: 'guarded', value: guarded ? '1' : '0' } satisfies Signal)
  }
  private activateOnWheel(box: Box, pane?: Pane) {
    const win = this.win
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized()) return
    if (isBackgroundDeck(win)) {
      if (!this.shouldActivate(box)) return
      win.focus()
    }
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
      if (wc.isDestroyed() || !this.shouldActivate(clip)) return false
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
    return this.web.activateAt(x, y, this.shouldActivate)
  }
  guest(e: Electron.IpcMainEvent, type: unknown, value: unknown) {
    const pane = this.sessions.owners.get(e.sender.id)
    if (!pane || e.senderFrame !== e.sender.mainFrame || !isXPage(e.sender.getURL())) return
    const signal = parseGuestSignal(type, value)
    if (!signal) return
    const key = pane.spec.key
    const staging = this.pending.get(key) === pane
    if (signal.type === 'rendered') {
      if (staging) {
        pane.rendered = signal.value
        this.finishReload(key)
      } else if (signal.value) this.revealInitial(pane)
      return
    }
    if (signal.type === 'region-requests') {
      if (this.canLookupRegions(pane))
        try {
          this.sessions.regions.watch(e.sender, pane.spec.profile, signal.value)
        } catch {}
      return
    }
    // A replacement page can prepare its rows, but cannot act on the current column.
    if (this.panes.get(key) !== pane) return
    const column = pane.spec.mode === 'column'
    switch (signal.type) {
      case 'post-menu':
        if (pane.spec.box && pane.host.getVisible() && (column || pane.spec.mode === 'search'))
          this.showPostMenu(signal.value, pane)
        return
      case 'wheel-focus':
        // Automatic timeline pulls also use trusted wheel events.
        if (
          this.layout?.prefs.activateOnScroll &&
          column &&
          pane.host.getVisible() &&
          !pane.refresher.active &&
          !pane.initial &&
          !pane.viewer &&
          !pane.spec.expanded
        ) {
          this.activateOnWheel(pane.host.getBounds(), pane)
          this.report(pane, 'focus')
        }
        return
      case 'profile-preview':
      case 'profile-follow':
      case 'profile-unfollow': {
        if (!column) return
        const handle = signal.value
        if (signal.type === 'profile-preview') this.sessions.previews.cancel(e.sender)
        if (
          handle &&
          this.visible(pane) &&
          !this.idle &&
          !pane.viewer &&
          !pane.spec.expanded &&
          !pane.refresher.active &&
          !pane.initial
        ) {
          if (signal.type === 'profile-preview') this.sessions.previews.show(e.sender, pane.spec.profile, handle)
          else
            this.sessions.previews.act(e.sender, handle, signal.type === 'profile-follow' ? 'follow' : 'unfollow')
        } else if (handle) e.sender.send('profile-preview', handle)
        return
      }
      case 'resize-column':
        if (pane.spec.resizeLeft && !pane.spec.expanded && !pane.viewer)
          this.report(pane, signal.type, signal.value)
        return
      case 'snooze-change':
        if (pane.spec.snoozedTopics?.length) this.sessions.snoozes.recheck(pane.spec.profile)
        return
      case 'refresh-tick':
        return this.refreshTick(pane, signal.value)
      case 'head-buttons':
        pane.headButtons = signal.value
        return
      case 'heads':
        if (column) pane.heads = signal.value
        return
      case 'notifications-increased': {
        if (!column) return
        const count = signal.value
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
        return
      }
      case 'incremental': {
        const step = signal.value
        const { refresher } = pane
        if (step === 'image') refresher.requestImage()
        else if (step === 'ready') refresher.begin()
        else if (step === 'filtering') refresher.filtering()
        else if (step === 'done') refresher.uncover()
        else this.captureTimeline(pane, step, signal.cover)
        return
      }
      case 'reading':
        pane.refresher.stop()
        if (this.pending.get(key)?.recovery) this.cancelReload(key)
        return
      case 'pointed':
        pane.pointed = signal.value
        if (pane.pointed) pane.refresher.stop()
        else {
          pane.nativeHover = false
          this.finishReload(key)
        }
        return
      case 'editing':
        pane.editing = signal.value
        if (pane.editing) this.cancelReload(key)
        this.configure()
        return
      case 'auth-options':
        if (pane.spec.mode === 'login') this.report(pane, signal.type, signal.value)
        return
      case 'identity':
        return this.report(pane, signal.type, signal.value)
      case 'avatar':
        return this.sessions.avatar(pane.spec.profile, signal.value)
      case 'listName': {
        const id = listId(e.sender.getURL())
        if (!id) return
        pane.list = { id, name: signal.value }
        return this.report(pane, signal.type, JSON.stringify(pane.list))
      }
      case 'quote-video':
        if (pane.viewer) pane.quoteVideo = signal.value
        return
      case 'expand':
        if (!column) return
        pane.viewer = signal.value
        pane.quoteVideo = false
        if (pane.viewer) {
          pane.refresher.stop()
          this.cancelReload(key)
        }
        return this.report(pane, signal.type, signal.value ? '1' : '0')
      case 'prior':
      case 'drop':
        return this.report(pane, signal.type, signal.value)
      case 'key':
        if (signal.value === 'reload' && !column) return this.command(key, signal.value)
        if (signal.value === 'search' || signal.value === 'toolbar') this.win.webContents.focus()
        return this.report(pane, signal.type, signal.value)
      case 'focus':
      case 'wheel':
      case 'auto':
        return this.report(pane, signal.type, signal.value)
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
  private fullscreenKey(event: Electron.Event, input: Electron.Input) {
    fullscreenKey(event, input, this.state().prefs.shortcuts, this.toggleFullscreen)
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
  showPostMenu(
    target: PostMenuTarget,
    pane?: MenuPane,
    source = pane?.spec.key,
    translation?: Translation,
    point?: Electron.Point,
  ) {
    if (this.paused) return
    const en = !!this.layout?.en
    const wc = pane?.view.webContents ?? (source ? this.web.contents(source) : undefined)
    const page =
      !pane && wc && !wc.isDestroyed() ? { url: wc.getURL(), back: wc.navigationHistory.canGoBack() } : undefined
    const items = menuTemplate(postMenu(this.state(), this.deckId(), source, target, en, page), (action) => {
      this.clearMenuGuard?.()
      this.runMenu(action, wc, pane, source, point)
    })
    if (translation) {
      if (items.length) items.push({ type: 'separator' })
      items.push({
        label: translation.translated
          ? en
            ? 'Show original'
            : '原文を表示'
          : en
            ? 'Translate to Japanese'
            : '日本語に翻訳',
        click: () => {
          this.clearMenuGuard?.()
          translation.toggle()
        },
      })
    }
    if (!items.length) return
    this.popup(Menu.buildFromTemplate(items), pane)
  }
  private runMenu(action: MenuAction, wc?: WebContents, pane?: MenuPane, source = '', point?: Electron.Point) {
    if (this.win.isDestroyed()) return
    const signal = (type: string, value: string) =>
      this.win.webContents.send('signal', {
        key: source,
        profile: pane?.spec.profile,
        type,
        value,
      } satisfies Signal)
    switch (action.type) {
      case 'copy':
        return void clipboard.writeText(action.text)
      case 'search':
        return signal('post-search', action.query)
      case 'deck':
        return signal('menu', JSON.stringify(action.action))
      case 'open':
        return void this.open(action.url, pane?.spec.profile, action.destination)
      case 'page':
        return void this.web.command(source, action.command)
      case 'copy-image':
      case 'save-image': {
        if (!wc || wc.isDestroyed()) return
        if (!pane && action.type === 'copy-image') return point && wc.copyImageAt(point.x, point.y)
        // A page keeps its own sign-in and referrer, which another request would lack.
        if (!pane && action.type === 'save-image') return wc.downloadURL(action.url)
        const { url } = action
        const work = action.type === 'save-image' ? this.saveMedia('image', url) : this.copyImage(url)
        void work.then((result) => {
          if (result === 'cancel' || this.win.isDestroyed()) return
          if (result === 'error' || action.type === 'copy-image') signal('image', action.type + ' ' + result)
        })
      }
    }
  }
  private async copyImage(url: string) {
    try {
      const image = nativeImage.createFromBuffer(await fetchBytes(url, maxMediaBytes, 'error'))
      if (image.isEmpty()) return 'error'
      const png = new Blob([new Uint8Array(image.toPNG())], { type: 'image/png' })
      await clipboard.write([new ClipboardItem({ 'image/png': png })])
      return 'ok'
    } catch {
      return 'error'
    }
  }
  // Runs a menu that the deck asked for. Resolves to the chosen number.
  deckMenu(items: MenuItem<number>[]) {
    return new Promise<number | null>((resolve) => {
      let chosen: number | null = null
      const menu = Menu.buildFromTemplate(menuTemplate(items, (id) => (chosen = id)))
      // Some platforms report the click after the menu has closed.
      menu.once('menu-will-close', () => setTimeout(() => resolve(chosen), 50))
      this.popup(menu)
    })
  }
  private popup(menu: Menu, pane?: MenuPane) {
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
  private report(p: Pane, type: string, value = '', batch?: Signal[]) {
    if (
      this.layout &&
      !this.win.isDestroyed() &&
      !this.win.webContents.isDestroyed() &&
      this.panes.get(p.spec.key) === p
    ) {
      const signal: Signal = { key: p.spec.key, type, value, profile: p.spec.profile }
      if (batch) batch.push(signal)
      else this.win.webContents.send('signal', signal)
    }
  }
  completed(pane: Pane, request: number) {
    pane.refresher.requestCompleted(request)
  }
  beforeRequest(source: Pane, requestId: number, request: TimelineRequest) {
    // Recheck before rejecting a request triggered by the first user
    // input after a pause. Keep sign-in, dialogs and manual loads usable.
    const column = source.spec.mode === 'column' && source.ready
    if (column && this.idle) this.checkIdle()
    const traffic = {
      paused: this.paused,
      idle: this.idle,
      column,
      viewer: !!source.viewer,
      expanded: !!source.spec.expanded,
      quoteVideo: !!source.quoteVideo,
    }
    if (holdsTimelineRequest(traffic, request)) return true
    // The post-detail request a quoted video needs does not count for the column.
    if (traffic.viewer || traffic.expanded) return false
    const { operation } = request
    if (
      operation &&
      this.panes.get(source.spec.key) === source &&
      countsForColumn(source.spec.url, source.operation, operation)
    )
      source.refresher.requestStarted(requestId)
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
    // Size each column before hiding it. With a zero-size viewport X
    // never mounts the first post in a replacement page.
    if (spec.mode !== 'column') host.setVisible(false)
    host.addChildView(view)
    this.win.contentView.addChildView(host)
    view.setBackgroundColor('#10151c')
    const wc = view.webContents
    trackEditMenu(
      wc,
      () => pane.owner?.win ?? this.win,
      () => !!this.layout?.en,
    )
    const pane: Pane = {
      shift: trackShift(wc),
      owner: this,
      spec,
      host,
      view,
      lifecycle: spec.mode === 'column' ? new TileLifecycle(wc, () => void pane.owner?.unhide(pane)) : undefined,
      failed: false,
      ready: false,
      composerSeen: false,
      // Only an author's region needs another page. X can defer mounting
      // Home indefinitely if we park its viewport while looking for ads.
      initial: !current && spec.mode === 'column' && filtersBy(spec.display.filter, 'regions'),
      operation: defaultOperation(spec.url, spec.display.homeTab),
      clock: new RefreshClock(),
      refresher: undefined as unknown as TileRefresh,
    }
    pane.refresher = new TileRefresh(Views.tilePort(pane))
    const { owners } = this.sessions
    const id = wc.id
    owners.set(id, pane)
    wc.once('destroyed', () => owners.delete(id))
    if (current) {
      this.pending.set(spec.key, pane)
      wc.setBackgroundThrottling(false)
      this.position(pane)
    } else this.panes.set(spec.key, pane)
    Views.observe(pane)
    this.load(pane, current)
    return pane
  }
  private load(pane: Pane, current?: Pane) {
    const { spec } = pane
    const wc = pane.view.webContents
    const load = async () => {
      if (wc.isDestroyed()) return
      // Start the deadline when the request gets a slot, never while queued.
      // A replacement also has to render before the deadline.
      const deadline =
        spec.mode === 'column'
          ? setTimeout(() => {
              if (wc.isDestroyed()) return
              wc.stop()
              Views.fail(pane, 'timeout')
            }, 45000)
          : undefined
      if (current) pane.timeout = deadline
      try {
        const history = current?.view.webContents.navigationHistory
        if (history && history.length() > 1)
          await wc.navigationHistory.restore({ entries: history.getAllEntries(), index: history.getActiveIndex() })
        else if (current)
          await wc.loadURL(current.view.webContents.getURL(), { extraHeaders: 'Cache-Control: no-cache\r\n' })
        else await wc.loadURL(spec.url)
      } catch (error) {
        const err = error as NodeJS.ErrnoException
        if (!wc.isDestroyed() && err.code !== 'ERR_ABORTED' && !pane.failed)
          Views.fail(pane, err.code || 'network')
      } finally {
        if (!current) clearTimeout(deadline)
      }
    }
    if (spec.mode !== 'column') return void load()
    this.sessions.loads.enqueue(pane, load)
    if (this.sessions.loads.isWaiting(pane)) this.report(pane, 'loading', 'waiting')
  }
  // After another window covered a tile, Chromium can keep its page hidden and
  // paint nothing even though the page has resumed. Showing the view again
  // makes Chromium read its visibility anew. It may still be catching up with
  // the window that moved away, so look more than once.
  private async unhide(pane: Pane) {
    const wc = pane.view.webContents
    for (const delay of [250, 1000, 3000]) {
      await wait(delay)
      if (wc.isDestroyed() || pane.owner !== this || !this.visible(pane)) return
      const state = await wc.executeJavaScript('document.visibilityState').catch(() => undefined)
      if (state !== 'hidden' || wc.isDestroyed() || pane.owner !== this || !this.visible(pane)) continue
      pane.host.setVisible(false)
      this.position(pane)
    }
  }
  private watchInitial(pane: Pane) {
    if (pane.initial && !pane.initialTimer) pane.initialTimer = setTimeout(() => this.revealInitial(pane), 15000)
  }
  private static fail(pane: Pane, msg: string) {
    const { owner, spec } = pane
    // Stopping an in-flight navigation can reject it after the retry is queued.
    if (owner?.sessions.loads.isWaiting(pane)) return
    pane.failed = true
    if (!owner) return
    if (owner.pending.get(spec.key) === pane) return owner.cancelReload(spec.key, msg)
    if (owner.panes.get(spec.key) !== pane) return
    pane.refresher.uncover()
    pane.editing = undefined
    pane.host.setVisible(false)
    owner.report(pane, 'error', msg)
    owner.configure()
  }
  // Register once for the life of the WebContents. All events follow its
  // current owner, never the BrowserWindow that first loaded the page.
  private static observe(pane: Pane) {
    const { spec, host } = pane
    const wc = pane.view.webContents
    const fail = (msg: string) => Views.fail(pane, msg)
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
    wc.on('before-input-event', (event, input) => {
      pane.owner?.fullscreenKey(event, input)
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
        pane.refresher.stop()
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
    wc.on('did-finish-load', () => {
      if (spec.mode === 'column' && pane.ready && !pane.failed)
        pane.owner?.report(pane, 'reloadSucceeded', String(Date.now()))
    })
    wc.on('did-stop-loading', () => {
      pane.owner?.report(pane, 'loading', '0')
      if (pane.owner?.pending.get(spec.key) === pane) pane.owner?.finishReload(spec.key)
    })
    wc.on('did-start-navigation', (_e, url, inPlace, main) => {
      if (main && pane.owner?.panes.get(spec.key) === pane) pane.owner?.cancelReload(spec.key)
      if (main && pane.refresher.active && !(inPlace && atBase(url, pane.spec.url))) {
        if (inPlace) pane.refresher.stop()
        else pane.refresher.uncover()
      }
      if (main && !inPlace) {
        pane.failed = false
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
      if ((spec.mode === 'column' || spec.mode === 'login') && status >= 400) return fail('HTTP ' + status)
      location()
    })
    wc.on('did-navigate-in-page', (_e, _u, main) => {
      if (main) location()
    })
    wc.on('dom-ready', () => {
      if (pane.owner && spec.mode === 'column') activateOnFirstClick(pane.owner.win)
      if (pane.failed || !isXPage(wc.getURL())) return
      pane.ready = true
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
  }
  private visible(p: Pane) {
    return !this.paused && p.host.getVisible() && !!p.clip && this.exposed(p.clip)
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
  private refreshTick(p: Pane, state: string, timers?: Signal[]) {
    if (!this.layout || p.spec.mode !== 'column' || !p.ready || p.failed || p.refresher.active) return
    const wc = p.view.webContents
    const { spec, clock, operation, unreadPending, refresher } = p
    const target = { spec, clock, operation, unreadPending, missedUpdates: refresher.missedUpdates }
    const { timer, command } = tickRefresh(target, {
      state,
      available:
        this.layout.prefs.rateReservePercent !== 100 && this.available(p) && atBase(wc.getURL(), p.spec.url),
      sender: wc.id,
      now: Date.now(),
      limits: this.sessions.limits,
      readActiveDemand: () => this.sessions.demand(p.spec.profile, p.operation),
    })
    if (timer) this.reportTimer(p, timer, timers)
    if (!command) return
    if (command === 'reload') return this.command(p.spec.key, command)
    // A navigation can discard the command before the guest acknowledges it.
    p.timeout = setTimeout(() => this.finishClock(p), 5000)
    wc.send('command', command)
  }
  private reportTimer(p: Pane, timer: RefreshTimer, timers?: Signal[]) {
    const encoded = JSON.stringify(timer)
    if (p.lastTimer !== encoded) {
      p.lastTimer = encoded
      this.report(p, 'timer', encoded, timers)
    }
  }
  private finishClock(p: Pane) {
    if (p.refresher.active || this.pending.has(p.spec.key)) return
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
  private captureTimeline(p: Pane, method: RefreshMethod | 'short', cover: 'dom' | 'image') {
    clearTimeout(p.timeout)
    p.refresher.start(method, cover)
  }
  // The refresh follows the pane's current window, which changes when a
  // tile moves to another deck.
  private static tilePort(p: Pane): TilePort {
    const wc = p.view.webContents
    return {
      quirks: tileQuirks,
      canRefresh: () => !!p.owner?.canRefresh(p),
      alive: () => !wc.isDestroyed(),
      operation: () => p.operation,
      send: (command) => wc.send('command', command),
      wheel(deltaY) {
        const { width, height } = p.view.getBounds()
        wc.sendInputEvent({
          type: 'mouseWheel',
          x: Math.floor(width / 2),
          y: Math.floor(height / 2),
          deltaX: 0,
          deltaY,
          canScroll: true,
          hasPreciseScrollingDeltas: true,
        })
      },
      viewHeight: () => p.view.getBounds().height,
      async capture() {
        const image = await wc.capturePage()
        return image.isEmpty() ? null : image.toDataURL()
      },
      showStill: (image) => p.owner?.report(p, 'still', image),
      setThrottling: (enabled) => wc.setBackgroundThrottling(enabled),
      position: () => p.owner?.position(p),
      recover() {
        const owner = p.owner
        if (!owner) return
        owner.create(p.spec, p).recovery = true
        owner.configure()
      },
      skipped: () => p.owner?.finishClock(p),
      uncovered() {
        const owner = p.owner
        if (!owner) return
        if (!wc.isDestroyed() && !owner.win.isDestroyed()) {
          owner.position(p)
          wc.setBackgroundThrottling(true)
        }
        owner.report(p, 'still', '')
        owner.finishClock(p)
        owner.finishReload(p.spec.key)
      },
    }
  }
  // Keep the current page interactive until both the navigation and X's asynchronous render have finished.
  private finishReload(key: string, settled = false) {
    const next = this.pending.get(key)
    const old = this.panes.get(key)
    if (
      !next?.rendered ||
      !next.ready ||
      !old ||
      old.refresher.active ||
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
    this.report(next, 'reloadSucceeded', String(Date.now()))
    this.configure()
    if (focused && next.host.getVisible()) next.view.webContents.focus()
  }
  private cancelReload(key: string, failed?: string) {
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
    if (failed && current) this.report(current, 'reloadFailed', failed)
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
      if (p.refresher.active && !this.canRefresh(p)) p.refresher.stop()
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
    const size = this.win.getContentSize()
    const clip = clipView(b, edge, size)
    if (!clip) {
      p.host.setVisible(false)
      return
    }
    // Preserve X's viewport and visibility while the shell shows the captured frame.
    const parked = p.initial || p.refresher.showsStill
    p.clip = clip
    p.host.setBounds(parked ? { ...clip, x: -clip.width } : clip)
    p.view.setBounds({
      x: b.x - clip.x,
      y: b.y - clip.y,
      width: b.width,
      height: b.height,
    })
    // Leave the shell's waiting and loading messages visible until the document arrives.
    p.host.setVisible(this.panes.get(p.spec.key) === p && (p.spec.mode !== 'column' || p.ready))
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
      pane.refresher.abort()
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
    const webProfiles = new Set(data.mounts.filter((m) => m.mode === 'web' && m.url).map((m) => m.profile))
    const webSessions = new Map<string, Session>()
    await Promise.all([
      ...[...webProfiles].map(async (profile) => {
        if (!profile) webSessions.set(profile, await this.prepareWeb())
        else {
          await this.sessions.prepare(profile)
          webSessions.set(profile, this.sessions.sessionFor(profile))
        }
      }),
      ...mounts.map((m) => this.sessions.prepare(m.profile, m.mode === 'login')),
    ])
    if (ticket !== this.sequence || this.win.isDestroyed()) return
    this.web.sync(data, this.arriving, webSessions)
    if (!data.prefs.sharedSpa) {
      this.failedGroups.clear()
      this.emptyTiles.clear()
    }
    const existing = new Set([...this.groups.values()].flatMap((page) => page.tiles.map((t) => t.key)))
    const groups = new Map(sharedGroups(data, existing, this.emptyTiles).map((row) => [groupId(row), row]))
    const active = new Map([...groups].filter(([id]) => !this.failedGroups.has(id)))
    const matched = matchGroups(active, this.groups)
    const destination = new Map<string, string>()
    for (const [id, row] of active) for (const tile of row) destination.set(tileIdentity(tile), id)
    const transfers = new Map<string, SharedTransfer>()
    const moves = [...this.groups.values()].filter((page) =>
      page.tiles.some((tile) => {
        const id = destination.get(tileIdentity(tile))
        return id && matched.get(id) !== page
      }),
    )
    if (moves.length) {
      const snapshots = await Promise.all(moves.map((page) => page.handoff()))
      if (ticket !== this.sequence || this.win.isDestroyed()) return
      for (const records of snapshots) for (const [key, state] of records) transfers.set(key, state)
    }
    for (const [key, state] of this.released) transfers.set(key, state)
    this.released.clear()
    const retained = new Set(matched.values())
    for (const page of this.groups.values()) if (!retained.has(page)) page.close()
    this.groups = matched
    const sharedKeys = new Set<string>()
    const fallbackUrls = new Map<string, string>()
    for (const { key, url } of this.emptyTiles.values()) if (url) fallbackUrls.set(key, url)
    for (const [id, row] of groups) {
      const failed = this.failedGroups.get(id)
      if (failed) {
        for (const [key, url] of failed) fallbackUrls.set(key, url)
        continue
      }
      for (const tile of row) {
        sharedKeys.add(tile.key)
        if (this.panes.has(tile.key)) this.remove(tile.key)
        this.deferred.delete(tile.key)
      }
      const group = this.groups.get(id)
      if (group) {
        group.update(row, data, transfers)
        continue
      }
      const profile = row[0].profile
      const page: SharedPage = new SharedPage(
        this.win,
        row,
        data,
        this.sessions.sessionFor(profile),
        this.sessions.shared,
        this.sessions.limits,
        {
          regions: this.sessions.regions,
          previews: this.sessions.previews,
          menu: (target, spec, view) => this.showPostMenu(target, { spec, view }),
          save: this.saveMedia,
        },
        () => this.paused || this.idle,
        (b) => this.exposed(b),
        () => {
          const current = [...this.groups].find(([, value]) => value === page)?.[0]
          if (!current) return
          this.failedGroups.set(current, page.searchUrls())
          this.groups.delete(current)
          page.close()
          if (this.layout && !this.win.isDestroyed()) void this.sync(this.layout).catch(console.error)
        },
        (empty, records) => {
          const current = [...this.groups].find(([, value]) => value === page)?.[0]
          if (!current) return
          const edits = page.searchUrls()
          for (const [i, [identity, state]] of records.entries()) {
            const { key } = page.tiles[i]
            if (empty.includes(i)) this.emptyTiles.set(identity, { key, url: edits.get(key) })
            else this.released.set(identity, state)
          }
          this.groups.delete(current)
          page.close()
          if (this.layout && !this.win.isDestroyed()) void this.sync(this.layout).catch(console.error)
        },
        (url) => {
          if (webUrl(url)) void this.open(url, profile)
        },
        transfers,
      )
      this.groups.set(id, page)
    }
    // Retain temporary search edits only for the failed group, not in the user's saved deck.
    for (const [i, m] of mounts.entries()) {
      const url = fallbackUrls.get(m.key)
      if (url) mounts[i] = { ...m, url }
    }
    for (const [key, p] of this.panes) {
      if (!mounts.some((m) => key === m.key && p.spec.url === m.url && p.spec.profile === m.profile))
        this.remove(key)
    }
    for (const spec of mounts) {
      if (sharedKeys.has(spec.key)) continue
      const existing = this.panes.get(spec.key)
      const known = existing ?? this.restore(data.deck, spec)
      if (!known && this.neverShown(spec)) {
        // The shell must not animate a spinner for a page nobody asked for yet.
        if (!this.deferred.has(spec.key)) {
          const signal: Signal = { key: spec.key, type: 'loading', value: '0', profile: spec.profile }
          this.win.webContents.send('signal', signal)
        }
        this.deferred.add(spec.key)
        continue
      }
      this.deferred.delete(spec.key)
      const pane = known ?? this.create(spec)
      if (existing && this.arriving.has(spec.key)) this.reportPage(pane)
      const show = !pane.spec.box && !!spec.box
      if (pane.spec.display.homeTab !== spec.display.homeTab && kindOf(spec.url) === 'home') {
        pane.heads = undefined
        this.cancelReload(spec.key)
        pane.refresher.stop()
        pane.operation = defaultOperation(spec.url, spec.display.homeTab)
      }
      if (pane.spec.box?.width !== spec.box?.width || pane.spec.box?.height !== spec.box?.height)
        pane.refresher.stop()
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
  // Create a tile's page when the tile first scrolls into view.
  private neverShown(spec: Mount) {
    if (spec.mode !== 'column' || !this.layout) return false
    return !spec.box || !clipView(spec.box, this.layout.left, this.win.getContentSize())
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
    p.refresher.dispose()
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(p.host)
  }
  private dispose(p: Pane) {
    this.sessions.loads.cancel(p)
    this.detach(p)
    this.sessions.close(p)
  }
  clear(closingDeck?: string) {
    for (const page of this.groups.values()) page.close()
    this.groups.clear()
    this.failedGroups.clear()
    this.emptyTiles.clear()
    this.released.clear()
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
          p.refresher.active ||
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
    this.web.forget(id)
    for (const [key, page] of this.groups)
      if (page.tiles[0].profile === id) {
        page.close()
        this.groups.delete(key)
      }
    for (const [key, p] of this.panes) if (p.spec.profile === id) this.remove(key)
    this.configure()
  }
  command(key: string, action: string) {
    if (this.paused && action !== 'header-leave') return
    if (action === 'wheel-focus') {
      if (!this.layout?.prefs.activateOnScroll) return
      const box = this.layout.mounts.find((m) => m.key === key)?.box
      const clip = box && clipView(box, this.layout.left, this.win.getContentSize())
      if (clip) this.activateOnWheel(clip)
      return
    }
    if (this.web.command(key, action)) return
    for (const page of this.groups.values()) if (page.command(key, action)) return
    const pane = this.panes.get(key)
    if (!pane) return
    const wc = pane.view.webContents
    if (action === 'still-ready') return pane.refresher.stillReady()
    if (action === 'still-cancel') return pane.refresher.stop()
    if (!['header-leave', 'header-enter'].includes(action)) pane.refresher.stop()
    if (action === 'reload' || action === 'base') {
      if (pane.viewer || pane.spec.expanded || this.sessions.loads.isWaiting(pane)) return
      this.report(pane, 'error', '')
      if (pane.failed || action === 'base' || (pane.spec.mode === 'column' && !pane.ready && !wc.getURL())) {
        this.cancelReload(key)
        if (wc.isLoading()) wc.stop()
        pane.failed = false
        this.load(pane)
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
