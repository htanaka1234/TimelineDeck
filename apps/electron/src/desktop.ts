import { isLinux, isWindows } from '@timelinedeck/platform/native'
import { resolveLayout } from '@timelinedeck/core/layout'
import {
  app,
  BrowserWindow,
  screen,
  nativeTheme,
  powerMonitor,
  type BrowserWindowConstructorOptions,
} from 'electron'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  webAddress,
  initialDeckOptions,
  type Box,
  type Column,
  webExtensionProfile,
  type Layout,
  type Signal,
  type Snapshot,
  type State,
} from '@timelinedeck/core/model'
import type { Action, Post } from '@timelinedeck/core/sample-posts'
import type { Drop } from '@timelinedeck/core/tiles'
import { samplePosts } from '@timelinedeck/core/sample-posts'
import { deckChild, keyOf, scoped, type Panel } from '@timelinedeck/core/panels'
import {
  applyChange,
  deckOptions,
  minimumWidth,
  planLink,
  transferTile,
  type Change,
  type LinkDestination,
} from '@timelinedeck/core/workspace'
import { DeckTray, glide } from './tray'
import { deckOutline, rememberWindow, placeWindow, watchWorkArea } from './windows'
import {
  fitWindow,
  minimumDeckHeight,
  panelBounds,
  switchPlacement,
  type Position,
} from '@timelinedeck/core/geometry'
import { WindowPositions } from '@timelinedeck/platform/positions'
import { trackEditMenu } from './menus'
import { Views, ViewSessions } from './views'
import { Extensions } from './extensions'
import { browsingSession } from './web-tiles'

export const index = path.join(__dirname, 'index.html')
export interface Surface {
  awaitingLayout?: NodeJS.Timeout
  win: BrowserWindow
  deck: string
  raised?: number
  placement?: ReturnType<typeof rememberWindow>
  panel?: Panel
  views?: Views
  warm?: boolean
  closingTogether?: boolean
  menu?: Electron.Point
}

export function localWindow(options: BrowserWindowConstructorOptions, setup = false) {
  const win = new BrowserWindow({
    title: 'TimelineDeck',
    icon: path.join(__dirname, isLinux ? 'mark-256.png' : 'app.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1218' : '#f4f6f9',
    ...options,
    webPreferences: {
      ...(setup ? { partition: 'setup' } : {}),
      preload: path.join(__dirname, 'preload.cjs'),
      additionalArguments: process.argv.includes('--test-deck') ? ['--test-deck'] : [],
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      navigateOnDragDrop: false,
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.session.setPermissionRequestHandler((sender, permission, callback, details) => {
    callback(
      permission === 'local-fonts' &&
        details.isMainFrame &&
        sender.mainFrame.name === 'deck-settings' &&
        sender.getURL() === pathToFileURL(index).href,
    )
  })
  return win
}

// Settings belongs to the app. Search and composition follow their deck.
export class Desktop {
  private positions: WindowPositions
  private raiseOrder = 0
  private quitting = false
  private parked: string[] = []
  private firstShell?: Promise<void>
  private tray?: DeckTray
  private readonly windows = new Map<Electron.WebContents, Surface>()
  private readonly decks = new Map<string, Surface>()
  private tilePreview?:
    | { source: Surface; target: Surface }
    | { source: Surface; target: undefined; outline: ReturnType<typeof deckOutline> }
  private readonly panels = new Map<string, Surface>()
  private readonly extensions: Extensions
  private webSession?: Promise<Electron.Session>
  readonly sessions: ViewSessions
  readonly avatars: Record<string, string> = {}
  posts = samplePosts
  private revision = 0

  constructor(
    profile: string,
    private test: boolean,
    private read: () => State,
    private persist: (next: State) => void,
    private openExternal: (url: string, profile?: string) => Promise<boolean>,
    private saveMedia: (win: BrowserWindow, format: string, data: unknown) => Promise<string>,
    private clear: (op: Promise<void>) => void,
  ) {
    this.positions = new WindowPositions(path.join(profile, 'window.json'), this.state)
    this.extensions = new Extensions(path.join(profile, 'extensions'), () => this.settings)
    this.sessions = new ViewSessions(
      this.extensions,
      (profile, value) => {
        const [handle, src] = value.split(' ')
        const key = profile + '/' + handle
        if (this.avatars[key] === src) return
        this.avatars[key] = src
        this.signal({ type: 'avatar', key: '', profile, value })
      },
      () => {
        const value = JSON.stringify(this.sessions.limits.readings(Date.now()))
        for (const { win } of this.decks.values()) {
          if (!win.isDestroyed())
            win.webContents.send('signal', { type: 'limits', key: '', value } satisfies Signal)
        }
      },
      () => this.loadOrder(),
      () => this.state.prefs.language,
    )
    this.sessions.limits.setReservePercent(this.state.prefs.rateReservePercent)
    // A suspended machine can sleep past a closed column's deadline.
    powerMonitor.on('resume', () => this.sessions.prune(this.state))
    app.on('before-quit', () => this.beforeQuit())
  }
  private get state() {
    return this.read()
  }
  private get settings() {
    const owner = this.panels.get('storage') ?? this.panels.get('settings') ?? this.decks.values().next().value
    if (!owner) throw Error('Window closed')
    return owner.win
  }
  forSender(wc: Electron.WebContents) {
    return this.windows.get(wc)
  }
  get resident() {
    // Tests that reopen a closed deck need the process to survive without a Linux tray.
    return !!this.tray || (isLinux && this.test && process.argv.includes('--test-tray'))
  }
  async start() {
    if (!isLinux && (!this.test || process.argv.includes('--test-tray'))) {
      try {
        this.tray = new DeckTray(
          (id) => void this.navigate(undefined, id, true),
          () => {
            const settings = this.panels.get('settings')
            if (settings) this.raise(settings.win)
            else void this.panel(this.current(), { mode: 'settings' })
          },
          () => this.activate(true),
        )
        this.tray.update(this.state)
      } catch (error) {
        // Never leave an unreachable background process without a tray icon.
        console.warn('Could not create tray icon', error)
        this.tray = undefined
      }
    }
    const initial = this.positions.open
    await Promise.all(initial.map((id) => this.createDeck(id)))
    this.warmComposer()
  }
  async addons(cmd: import('@timelinedeck/core/model').AddonCommand, en: boolean, owner: BrowserWindow) {
    await Promise.all([this.prepareWeb(), ...this.state.profiles.map((p) => this.sessions.prepare(p.id))])
    const items = await this.extensions.run(cmd, en, owner)
    if (['install', 'remove', 'update', 'toggle', 'default', 'feedback', 'autoUpdate'].includes(cmd.action))
      this.signal({ type: 'addons', key: '', value: JSON.stringify(items) })
    if (cmd.action === 'autoUpdate' && cmd.value) this.checkExtensionUpdates(en)
    return items
  }
  checkExtensionUpdates(en: boolean) {
    const getOwner = () => {
      if (this.quitting) return
      return [this.panels.get('settings'), this.current(), ...this.decks.values()].find((surface) => {
        const win = surface?.win
        return win && !win.isDestroyed() && !win.isMinimized() && (this.test || win.isVisible())
      })?.win
    }
    void this.extensions
      .checkAutomaticUpdates(en, getOwner, (items) => {
        this.signal({ type: 'addons', key: '', value: JSON.stringify(items) })
      })
      .catch(console.error)
  }
  private prepareWeb() {
    return (this.webSession ??= (async () => {
      const session = browsingSession(() => this.state.prefs.language)
      await this.extensions.attach(webExtensionProfile, session)
      return session
    })())
  }
  private manage(surface: Surface) {
    const { win, panel } = surface
    const wc = win.webContents
    this.windows.set(wc, surface)
    if (this.test) wc.setBackgroundThrottling(false)
    if (!panel || ['login', 'search', 'compose', 'detail'].includes(panel.mode)) {
      surface.views = new Views(
        win,
        this.sessions,
        (url, profile, destination) => this.openLink(surface, url, profile, destination),
        () => this.state,
        () => surface.deck,
        () => this.prepareWeb(),
        (format, data) => this.saveMedia(win, format, data),
        this.test,
        surface.placement?.toggleFullscreen,
      )
    }
    trackEditMenu(
      wc,
      () => win,
      () => this.english(),
    )
    wc.on('render-process-gone', () => {
      this.clearTilePreview(surface)
      surface.views?.clear()
    })
    win.once('close', () => this.detach(surface, wc))
    win.once('closed', () => this.detach(surface, wc))
    win.on('query-session-end', () => this.beforeQuit())
    return this.loadShell(win)
  }
  // The app's own pages share a renderer. Loading several while it is still
  // starting can break a window's connection to it, so the first loads alone.
  private loadShell(win: BrowserWindow) {
    if (this.firstShell) return this.firstShell.then(() => (win.isDestroyed() ? undefined : win.loadFile(index)))
    const loading = win.loadFile(index)
    this.firstShell = loading.catch(() => {})
    return loading
  }
  private record() {
    for (const [deck, { placement }] of this.decks) this.positions.remember(deck, placement!.position())
    this.positions.save(this.decks.size ? [...this.decks.keys()] : this.parked, this.state)
  }
  private beforeQuit() {
    if (this.quitting) return
    this.quitting = true
    if (this.tilePreview) this.clearTilePreview(this.tilePreview.source)
    this.sessions.prune()
    this.record()
  }
  private detach(surface: Surface, wc: Electron.WebContents) {
    if (!this.windows.delete(wc)) return
    this.clearTilePreview(surface)
    const { panel, win, deck, placement } = surface
    if (panel) {
      this.panels.delete(this.panelId(panel, deck))
      if (panel.mode === 'settings' && !win.isDestroyed()) {
        for (const child of win.getChildWindows()) if (!child.isDestroyed()) child.setParentWindow(null)
      }
      if (keyOf(panel) === 'login') this.clear(this.sessions.cancelLogin(this.state.profiles.map((p) => p.id)))
    } else {
      if (!this.quitting) {
        if (!win.isDestroyed()) this.positions.remember(deck, placement!.position())
        // A minimize or native close replaces the previous single restore
        // target. Never restore a deleted deck or overwrite a group close.
        if (!surface.closingTogether && this.state.decks.some((d) => d.id === deck)) this.parked = [deck]
      }
      this.decks.delete(deck)
      clearTimeout(surface.awaitingLayout)
      if (!this.quitting) {
        this.record()
        this.releaseChildren(deck)
      }
    }
    const keep = !panel && !this.quitting && this.state.decks.some((d) => d.id === deck)
    surface.views?.clear(keep ? deck : undefined)
    if (this.quitting) return
    this.sessions.loads.pump()
    this.publish()
    if (panel?.mode === 'compose' && !surface.warm) setImmediate(() => this.warmComposer())
  }
  private minimum(id: string) {
    return minimumWidth(
      this.state.decks.find((d) => d.id === id)!,
      this.state.prefs,
    )
  }
  private async createDeck(deck: string, origin?: BrowserWindow) {
    const minimum = this.minimum(deck)
    const { bounds, maximized } = placeWindow(minimum, this.positions.get(deck), origin)
    const win = localWindow({
      ...bounds,
      minWidth: Math.min(minimum, bounds.width),
      minHeight: Math.min(minimumDeckHeight, bounds.height),
      show: !this.test,
      transparent: isWindows,
      frame: !isWindows,
      ...(isWindows ? { backgroundColor: '#00000000' } : {}),
      alwaysOnTop: this.onTop(deck),
    })
    // Decks share a renderer. Chromium gives every deck after the first an opaque
    // base color unless the color is set again before the page loads.
    if (isWindows) win.setBackgroundColor('#00000000')
    const surface = {
      win,
      deck,
      placement: rememberWindow(win, () => this.state.prefs.shortcuts),
      raised: ++this.raiseOrder,
    }
    this.waitForLayout(surface)
    this.decks.set(deck, surface)
    win.on('focus', () => this.markFront(surface))
    win.on('restore', () => this.markFront(surface))
    if (!isLinux) {
      win.on('minimize', () => {
        setImmediate(() => {
          if (!this.quitting && !win.isDestroyed() && win.isMinimized()) win.close()
        })
      })
    }
    if (maximized) surface.placement.maximize()
    await this.manage(surface)
  }
  private onTop(id: string) {
    const deck = this.state.decks.find((d) => d.id === id)
    return !!deck && deckOptions(deck).alwaysOnTop
  }
  private raise(win: BrowserWindow) {
    if (win.isMinimized()) win.restore()
    if (!this.test) win.show()
    win.focus()
  }
  private markFront(surface: Surface) {
    surface.raised = ++this.raiseOrder
    this.sessions.loads.pump()
    this.updateDeckList()
  }
  private waitForLayout(surface: Surface) {
    clearTimeout(surface.awaitingLayout)
    // A failed renderer must not block the other decks indefinitely.
    surface.awaitingLayout = setTimeout(() => this.layoutReady(surface), 5000)
  }
  private layoutReady(surface: Surface) {
    clearTimeout(surface.awaitingLayout)
    surface.awaitingLayout = undefined
    this.sessions.loads.pump()
  }
  private *loadOrder() {
    for (const surface of this.orderedDecks()) {
      if (surface.awaitingLayout) return
      if (surface.views) yield surface.views
    }
  }
  private updateDeckList() {
    const settings = this.panels.get('settings')
    if (!this.quitting && settings && !settings.win.isDestroyed())
      settings.win.webContents.send('snapshot', this.snapshot(settings))
  }
  // The settings window keeps its original editing target. Only the deck
  // highlight follows focus, even when a dialog is above all deck windows.
  private frontDeck() {
    return this.orderedDecks().find(({ win }) => !win.isMinimized() && (this.test || win.isVisible()))?.deck
  }
  private orderedDecks() {
    return [...this.decks.values()]
      .filter(({ win }) => !win.isDestroyed())
      .sort((a, b) => Number(this.onTop(b.deck)) - Number(this.onTop(a.deck)) || (b.raised ?? 0) - (a.raised ?? 0))
  }
  private current() {
    return this.decks.get(this.state.active) ?? this.decks.values().next().value
  }
  activate(fromTray = false) {
    if (this.quitting) return
    if (!this.parked.length || (this.decks.size && !fromTray)) {
      const target = this.current()
      if (target) this.raise(target.win)
      return
    }
    const ids = this.decks.size ? this.parked.slice(-1) : this.parked
    this.parked = []
    for (const id of ids) void this.navigate(undefined, id, true)
  }
  activateFromDock() {
    // A visible settings/draft window must not hide an entirely parked group.
    if (!this.decks.size) this.activate()
  }
  closeDecks() {
    const all = [...this.decks.values()]
    this.parked = all
      .filter(({ win }) => !win.isMinimized() && (this.test || win.isVisible()))
      .map(({ deck }) => deck)
    for (const surface of all) {
      surface.closingTogether = true
      surface.win.close()
    }
  }
  minimize(surface: Surface) {
    if (isLinux) return surface.win.minimize()
    const other = [...this.decks.values()].find(
      ({ win }) => win !== surface.win && win.isVisible() && !win.isMinimized(),
    )
    if (isWindows && this.tray && surface.win.isVisible()) {
      try {
        const target = other?.win.getContentBounds()
        const to = target
          ? { x: target.x + (other?.menu?.x ?? 8), y: target.y + (other?.menu?.y ?? 110) }
          : this.tray.target()
        glide(surface.win.getBounds(), to)
      } catch (error) {
        console.warn('Could not animate deck', error)
      }
    }
    surface.win.close()
  }
  private panelId(panel: Panel, deck: string) {
    return (scoped(panel) ? deck + '/' : '') + keyOf(panel)
  }
  private releaseChildren(deck: string) {
    for (const child of [...this.panels.values()]) {
      if (child.deck !== deck || !scoped(child.panel!) || child.win.isDestroyed()) continue
      // Preserve an open draft when its deck is parked or switches away.
      if (child.panel?.mode === 'compose' && !child.warm) child.win.setParentWindow(null)
      else child.win.close()
    }
  }
  private panelsOnTop() {
    return [...this.decks.keys()].some((id) => this.onTop(id))
  }
  snapshot(surface: Surface): Snapshot {
    const active = surface.deck
    return {
      state: { ...this.state, active },
      topmost: surface.panel || surface.win.isFullScreen() ? undefined : surface.win.isAlwaysOnTop(),
      open: [...this.decks.keys()],
      frontDeck: surface.panel?.mode === 'settings' ? this.frontDeck() : undefined,
      revision: ++this.revision,
    }
  }
  signal(event: Signal) {
    for (const wc of this.windows.keys()) if (!wc.isDestroyed()) wc.send('signal', event)
  }
  private publish() {
    this.tray?.update(this.state)
    const top = this.panelsOnTop()
    for (const [wc, surface] of this.windows) {
      const { win, panel, deck } = surface
      // Closing a deleted deck can synchronously close its editors. Do not
      // publish an intermediate snapshot with a missing active deck.
      if (win.isDestroyed() || wc.isDestroyed() || !this.state.decks.some((d) => d.id === deck)) continue
      if (!panel) surface.placement!.setMinimum(this.minimum(deck))
      const owner = panel && deckChild(panel) ? this.decks.get(deck)?.win : undefined
      if (owner && win.getParentWindow() !== owner) win.setParentWindow(owner)
      const pinned = !panel || owner ? this.onTop(deck) : top
      if (win.isAlwaysOnTop() !== pinned) win.setAlwaysOnTop(pinned)
      wc.send('snapshot', this.snapshot(surface))
    }
  }
  private bind(surface: Surface, id: string) {
    this.clearTilePreview(surface)
    this.parked = this.parked.filter((key) => key !== id)
    const current = surface.placement!.position()
    this.positions.remember(surface.deck, current)
    this.decks.delete(surface.deck)
    this.releaseChildren(surface.deck)
    surface.views?.clear()
    surface.deck = id
    this.waitForLayout(surface)
    const minimum = this.minimum(id)
    surface.placement!.switchTo(
      switchPlacement(current, minimum, screen.getDisplayMatching(current).workArea, this.positions.get(id)),
      minimum,
    )
    this.decks.set(id, surface)
  }
  async navigate(sender: Surface | undefined, id: string, separate: boolean) {
    if (this.quitting || !this.state.decks.some((d) => d.id === id)) return
    const existing = this.decks.get(id)
    if (existing) {
      this.markFront(existing)
      return this.raise(existing.win)
    }
    const current = sender && this.decks.get(sender.deck)
    if (separate || !current) {
      this.parked = this.parked.filter((key) => key !== id)
      const loading = this.createDeck(id, sender?.win)
      this.publish()
      await loading
    } else {
      this.persist({ ...this.state, active: id })
      this.bind(current, id)
      this.markFront(current)
      this.publish()
      this.raise(current.win)
    }
    this.record()
    this.warmComposer()
  }
  private warmComposer() {
    if (this.quitting) return
    const { prefs, profiles, decks } = this.state
    for (const deck of decks) {
      const current = this.decks.get(deck.id)
      const draft = this.panels.get(deck.id + '/compose')
      if (!current || (draft && !draft.warm)) continue
      if (!prefs.warm || !profiles.length) {
        draft?.win.close()
        continue
      }
      const profile = (!prefs.reset && deck.lastPoster) || deck.primary
      if (draft?.panel?.mode === 'compose' && draft.panel.profile === profile) continue
      void this.panel(current, { mode: 'compose', profile, primary: deck.primary, deck: deck.id }, true)
    }
  }
  async panel(sender: Surface | undefined, panel: Panel, warm = false) {
    if (this.quitting) return
    const deck = sender?.deck ?? this.parked[0] ?? this.state.active
    const id = this.panelId(panel, deck)
    const existing = this.panels.get(id)
    if (existing) {
      // Reopening a composer or login brings the current draft/flow forward.
      if (
        existing === sender ||
        existing.warm ||
        (panel.mode === 'add' && sender?.panel) ||
        (panel.mode === 'edit' && panel.confirmRemove) ||
        ['settings', 'detail', 'picture', 'search'].includes(panel.mode)
      ) {
        existing.panel = panel
        existing.deck = deck
        existing.warm = warm
        existing.win.webContents.send('snapshot', this.snapshot(existing))
        existing.win.webContents.send('panel', panel)
      }
      if (!warm && existing !== sender) this.raise(existing.win)
      return
    }
    const parent = deckChild(panel)
      ? this.decks.get(deck)?.win
      : panel.mode === 'login'
        ? this.panels.get('settings')?.win
        : undefined
    const bounds =
      (parent ?? sender?.win)?.getBounds() ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const win = localWindow({
      ...panelBounds(panel.mode, bounds, screen.getDisplayMatching(bounds).workArea, this.panels.size),
      frame: false,
      modal: false,
      parent,
      show: false,
      alwaysOnTop: deckChild(panel) && parent ? this.onTop(deck) : this.panelsOnTop(),
    })
    const surface: Surface = { win, deck, panel, warm }
    watchWorkArea(win)
    this.panels.set(id, surface)
    if (panel.mode === 'settings') this.panels.get('login')?.win.setParentWindow(win)
    await this.manage(surface)
    if (panel.mode === 'search') this.publish()
    if (!win.isDestroyed() && !warm) {
      this.raise(win)
      if (panel.mode === 'settings') {
        const login = this.panels.get('login')
        if (login) this.raise(login.win)
      }
    }
  }
  private english() {
    const { language } = this.state.prefs
    return language === 'en' || (language === 'system' && !app.getLocale().startsWith('ja'))
  }
  async sync(sender: Surface, layout: Layout) {
    if (!sender.views || sender.deck !== layout.deck) return
    sender.menu = layout.menu
    const next = resolveLayout(
      this.state,
      layout,
      sender.panel,
      this.decks,
      this.panels.has(layout.deck + '/search'),
    )
    if (next && (await sender.views.sync(next)) && sender.awaitingLayout) this.layoutReady(sender)
  }
  private save(
    next: State,
    options: { closeEmpty?: boolean; move?: { from: Views; tile: string; openAt?: Position } } = {},
  ) {
    const before = this.state
    this.persist(next)
    const { move, closeEmpty } = options
    if (move) {
      if (move.openAt) {
        this.positions.remember(next.active, move.openAt)
        void this.createDeck(next.active).catch(console.error)
      }
      const destination = this.decks.get(next.active)?.views
      if (destination) move.from.transfer(move.tile, destination)
    }
    this.sessions.prune(next)
    this.sessions.limits.setReservePercent(next.prefs.rateReservePercent)
    this.parked = this.parked.filter((id) => next.decks.some((d) => d.id === id))
    if (before.prefs.theme !== next.prefs.theme) nativeTheme.themeSource = next.prefs.theme
    for (const p of before.profiles)
      if (!next.profiles.some((a) => a.id === p.id)) {
        this.clear(this.sessions.forget(p.id))
        for (const key of Object.keys(this.avatars)) if (key.startsWith(p.id + '/')) delete this.avatars[key]
      }
    for (const [id, surface] of this.decks) {
      if (next.decks.some((d) => d.id === id)) continue
      if (this.decks.size === 1 && !closeEmpty) this.bind(surface, next.active)
      else {
        if (this.decks.size === 1 && !this.parked.length) this.parked = [next.active]
        surface.win.close()
      }
    }
    for (const child of this.panels.values()) {
      if (next.decks.some((d) => d.id === child.deck)) continue
      if (scoped(child.panel!)) child.win.close()
      else child.deck = next.active
    }
  }
  async openLink(sender: Surface, url: string, profile?: string, destination?: LinkDestination) {
    if (this.quitting) return false
    const route = planLink(this.state, sender.deck, url, profile, destination)
    if (!route) return false
    if (!route.change) return this.openExternal(route.url, route.profile)
    const { deck, tile, change } = route
    this.save(applyChange(this.state, deck, change))
    this.publish()
    const surface = this.decks.get(deck)
    // The tile for every deck's links can sit in a deck without a window. It loads its URL when opened.
    if (!surface) await this.navigate(sender, deck, true)
    surface?.views?.navigateWeb(tile, route.url)
    surface?.win.webContents.send('signal', { type: 'reveal-column', key: tile } satisfies Signal)
    return true
  }
  extensionPopup(sender: Surface, tile: string, key: string, anchor: Box) {
    if (sender.panel) return
    const column = this.state.decks.find((d) => d.id === sender.deck)?.columns.find((c) => c.id === tile)
    if (column?.kind !== 'web') return
    return this.extensions.popup(
      column.profile || webExtensionProfile,
      key,
      sender.win,
      sender.views?.webContentsForTile(tile),
      anchor,
    )
  }
  webAddress(sender: Surface, tile: string, raw: string, shift = false) {
    if (this.quitting || sender.panel || typeof raw !== 'string') return false
    const url = webAddress(raw)
    if (
      !url ||
      !this.state.decks.some(
        (d) => d.id === sender.deck && d.columns.some((c) => c.id === tile && c.kind === 'web'),
      )
    )
      return false
    if (shift && this.state.prefs.preferredBrowser === 'web')
      return this.openLink(sender, url, undefined, { type: 'adjacent', tile })
    this.save(applyChange(this.state, sender.deck, { type: 'edit-column', id: tile, patch: { url } }))
    this.publish()
    sender.views?.navigateWeb(tile, url)
    return true
  }
  private tileTarget(point: Electron.Point) {
    return this.orderedDecks().find(({ win }) => {
      if (win.isMinimized() || (!this.test && !win.isVisible())) return false
      const { x, y, width, height } = win.getBounds()
      return point.x >= x && point.x < x + width && point.y >= y && point.y < y + height
    })
  }
  private tilePoint(target: Surface, point: Electron.Point) {
    const { x, y } = target.win.getContentBounds()
    const zoom = target.win.webContents.getZoomFactor()
    return { x: (point.x - x) / zoom, y: (point.y - y) / zoom }
  }
  private clearTilePreview(surface: Surface) {
    const preview = this.tilePreview
    if (!preview || (surface !== preview.source && surface !== preview.target)) return
    this.tilePreview = undefined
    if (!preview.target) return preview.outline.destroy()
    const { win } = preview.target
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('tile-drag', null)
  }
  private detachedBounds(sender: Surface, column: Column, { x, y }: Electron.Point) {
    const area = screen.getDisplayNearestPoint({ x, y }).workArea
    const width = minimumWidth({ ...initialDeckOptions, columns: [column] }, this.state.prefs)
    const height = Math.max(minimumDeckHeight, sender.win.getBounds().height)
    return fitWindow({ x, y, width, height }, [area])
  }
  dragTile(sender: Surface, deck: string, point: (Electron.Point & { tile: string }) | null) {
    if (this.quitting || this.decks.get(deck) !== sender) return
    if (!point || !Number.isSafeInteger(point.x) || !Number.isSafeInteger(point.y))
      return this.clearTilePreview(sender)
    const target = this.tileTarget(point)
    if (this.tilePreview && (this.tilePreview.source !== sender || this.tilePreview.target !== target))
      this.clearTilePreview(this.tilePreview.source)
    if (target === sender) return
    if (!target) {
      const column = this.state.decks.find((d) => d.id === deck)?.columns.find((c) => c.id === point.tile)
      if (!column) return this.clearTilePreview(sender)
      const bounds = this.detachedBounds(sender, column, point)
      if (this.tilePreview && !this.tilePreview.target) this.tilePreview.outline.move(bounds)
      else this.tilePreview = { source: sender, target, outline: deckOutline(bounds) }
      return
    }
    this.tilePreview = { source: sender, target }
    target.win.webContents.send('tile-drag', this.tilePoint(target, point))
  }
  private requestSlot(target: Surface, point: Electron.Point) {
    const wc = target.win.webContents
    const request = crypto.randomUUID()
    const channel = 'tile-slot-' + request
    const ipc = wc.ipc
    return new Promise<Drop | null>((resolve) => {
      const timeout = setTimeout(() => {
        ipc.removeListener(channel, receive)
        resolve(null)
      }, 2000)
      function receive(event: Electron.IpcMainEvent, drop: Drop | null) {
        clearTimeout(timeout)
        resolve(
          event.senderFrame === wc.mainFrame && drop && ['before', 'after', 'above', 'below'].includes(drop.side)
            ? drop
            : null,
        )
      }
      ipc.once(channel, receive)
      wc.send('tile-drag', this.tilePoint(target, point), request)
    })
  }
  async dropTile(sender: Surface, source: string, tile: string, point: Electron.Point & { title: string }) {
    if (
      this.quitting ||
      sender.panel ||
      !sender.views ||
      sender.deck !== source ||
      this.decks.get(source) !== sender ||
      typeof tile !== 'string' ||
      !point ||
      typeof point.title !== 'string' ||
      !Number.isSafeInteger(point.x) ||
      !Number.isSafeInteger(point.y)
    )
      return false

    const target = this.tileTarget(point)
    if (target === sender) return false
    const deck = target?.deck ?? crypto.randomUUID()
    let drop: Drop | undefined
    if (target && this.state.decks.find((d) => d.id === deck)?.columns.length) {
      const slot = await this.requestSlot(target, point)
      if (!slot || this.quitting || this.decks.get(source) !== sender || this.decks.get(deck) !== target)
        return false
      drop = slot
    }
    const next = transferTile(
      this.state,
      source,
      tile,
      target ? { type: 'deck', id: deck, drop } : { type: 'new', id: deck, title: point.title },
    )
    if (next === this.state) return false

    this.clearTilePreview(sender)
    const openAt = target
      ? undefined
      : {
          ...this.detachedBounds(sender, next.decks.find((d) => d.id === deck)!.columns[0], point),
          maximized: false,
        }
    this.save(next, { move: { from: sender.views, tile, openAt } })
    if (target) this.raise(target.win)
    this.publish()
    target?.win.webContents.send('signal', { type: 'reveal-column', key: tile } satisfies Signal)
    this.record()
    this.warmComposer()
    return true
  }

  // Reply with the sender's committed snapshot. The broadcast copy can arrive
  // after this reply, which would briefly show the previous value.
  change(sender: Surface, deck: string, change: Change): Snapshot | boolean {
    if (this.quitting || sender.deck !== deck || (sender.panel && change.type === 'window')) return false
    const before = this.state
    const next = applyChange(before, deck, change)
    this.save(next, { closeEmpty: change.type === 'remove-column' || change.type === 'move-to-deck' })
    this.publish()
    if (next.decks.length < before.decks.length) this.record()
    this.warmComposer()
    const column =
      change.type === 'add-column'
        ? change.column.id
        : change.type === 'move-column' ||
            change.type === 'place-tile' ||
            (change.type === 'edit-column' && sender.panel)
          ? change.id
          : ''
    if (column) this.decks.get(deck)?.win.webContents.send('signal', { type: 'reveal-column', key: column })
    // A removed deck can close or rebind its own windows. Publish has already
    // skipped any surface without an active deck.
    if (sender.win.isDestroyed() || !this.state.decks.some((d) => d.id === sender.deck)) return true
    return this.snapshot(sender)
  }
  seed(next: State) {
    if (!this.test || this.decks.size !== 1) return false
    this.save(next)
    const surface = this.decks.values().next().value!
    if (surface.deck !== next.active) this.bind(surface, next.active)
    return true
  }
  demo(sender: Surface, post: Post, action?: Action) {
    if (this.state.profiles.length) return
    this.posts = action
      ? this.posts.map((p) => (p.id === post.id ? { ...p, [action]: !p[action] } : p))
      : [post, ...this.posts]
    for (const wc of this.windows.keys()) wc.send('posts', this.posts)
    if (!action) this.decks.get(sender.deck)?.win.webContents.send('signal', { type: 'demo-post', key: '' })
  }
}
