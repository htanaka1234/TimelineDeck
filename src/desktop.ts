import { app, BrowserWindow, nativeTheme, type BrowserWindowConstructorOptions } from 'electron'
import path from 'node:path'
import type { Layout, Signal, Snapshot, State } from './model'
import type { Action, Post } from './sample-posts'
import { samplePosts } from './sample-posts'
import { keyOf, scoped, type Panel } from './panels'
import { applyChange, deckOptions, type Change } from './workspace'
import { panelBounds, rememberWindow, WindowPositions } from './windows'
import { Views, ViewSessions } from './views'
import { Extensions } from './extensions'

export const index = path.join(__dirname, 'index.html')
export interface Surface {
  win: BrowserWindow
  deck: string
  placement?: ReturnType<typeof rememberWindow>
  panel?: Panel
  views?: Views
  warm?: boolean
}

export function localWindow(options: BrowserWindowConstructorOptions, setup = false) {
  const win = new BrowserWindow({
    title: 'TimelineDeck',
    icon: path.join(__dirname, 'app.ico'),
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1218' : '#f4f6f9',
    ...options,
    webPreferences: {
      ...(setup ? { partition: 'setup' } : {}),
      preload: path.join(__dirname, 'preload.cjs'),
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
  wc.session.setPermissionRequestHandler((_wc, _p, callback) => callback(false))
  return win
}

// BrowserWindow ownership lives here. A deck is a binding, never an app
// parent. Only the login flow uses native parenting to stay above Settings.
export class Desktop {
  private positions: WindowPositions
  private quitting = false
  private readonly windows = new Map<Electron.WebContents, Surface>()
  private readonly decks = new Map<string, Surface>()
  private readonly panels = new Map<string, Surface>()
  private readonly extensions: Extensions
  readonly sessions: ViewSessions
  readonly avatars: Record<string, string> = {}
  posts = samplePosts

  constructor(
    profile: string,
    private test: boolean,
    private read: () => State,
    private persist: (next: State) => void,
    private open: (url: string) => Promise<boolean>,
    private saveMedia: (win: BrowserWindow, format: string, data: unknown) => Promise<string>,
    private clear: (op: Promise<void>) => void,
  ) {
    this.positions = new WindowPositions(path.join(profile, 'window.json'), this.state)
    this.extensions = new Extensions(path.join(profile, 'extensions'), () => this.settings)
    this.sessions = new ViewSessions(this.extensions, (profile, value) => {
      const [handle, src] = value.split(' ')
      const key = profile + '/' + handle
      if (this.avatars[key] === src) return
      this.avatars[key] = src
      this.signal({ type: 'avatar', key: '', profile, value })
    })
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
  async start() {
    const initial = this.positions.open
    await Promise.all(initial.map((id) => this.createDeck(id)))
    this.warmComposer()
  }
  async addons(cmd: import('./model').AddonCommand, en: boolean) {
    await Promise.all(this.state.profiles.map((p) => this.sessions.prepare(p.id)))
    return this.extensions.run(cmd, en)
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
        this.open,
        (format, data) => this.saveMedia(win, format, data),
        this.test,
        !panel,
      )
    }
    wc.on('render-process-gone', () => surface.views?.clear())
    win.once('close', () => this.detach(surface, wc))
    win.once('closed', () => this.detach(surface, wc))
    win.on('query-session-end', () => this.beforeQuit())
    return win.loadFile(index)
  }
  private record() {
    for (const [deck, { placement }] of this.decks) this.positions.remember(deck, placement!.position())
    this.positions.save([...this.decks.keys()], this.state)
  }
  private beforeQuit() {
    if (this.quitting) return
    this.quitting = true
    this.record()
  }
  private detach(surface: Surface, wc: Electron.WebContents) {
    if (!this.windows.delete(wc)) return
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
        if (this.decks.size === 1) this.record()
      }
      this.decks.delete(deck)
      if (!this.quitting) {
        if (this.decks.size) this.record()
        for (const child of [...this.panels.values()]) {
          if ((child.deck === deck && scoped(child.panel!)) || (child.warm && !this.decks.size)) child.win.close()
        }
      }
    }
    surface.views?.clear()
    if (this.quitting) return
    this.publish()
    if (panel?.mode === 'compose' && !surface.warm) setImmediate(() => this.warmComposer())
  }
  private async createDeck(deck: string, origin?: BrowserWindow) {
    const { bounds, maximized } = this.positions.placement(deck, origin)
    const windows = process.platform === 'win32'
    const win = localWindow({
      ...bounds,
      minWidth: Math.min(780, bounds.width),
      minHeight: Math.min(560, bounds.height),
      show: !this.test,
      transparent: windows,
      frame: !windows,
      ...(windows ? { backgroundColor: '#00000000' } : {}),
      alwaysOnTop: this.onTop(deck),
    })
    const surface = { win, deck, placement: rememberWindow(win) }
    this.decks.set(deck, surface)
    if (maximized) win.maximize()
    await this.manage(surface)
  }
  private onTop(id: string) {
    const deck = this.state.decks.find((d) => d.id === id)
    return !!deck && deckOptions(deck, this.state.prefs).alwaysOnTop
  }
  private raise(win: BrowserWindow) {
    if (win.isMinimized()) win.restore()
    if (!this.test) win.show()
    win.focus()
  }
  activate() {
    const target = this.decks.get(this.state.active) ?? this.decks.values().next().value
    if (target) this.raise(target.win)
    else void this.createDeck(this.state.active).then(() => this.publish())
  }
  private panelId(panel: Panel, deck: string) {
    return (scoped(panel) ? deck + '/' : '') + keyOf(panel)
  }
  private panelsOnTop() {
    return [...this.decks.keys()].some((id) => this.onTop(id))
  }
  snapshot(surface: Surface): Snapshot {
    const active = surface.deck
    return {
      state: { ...this.state, active },
      open: [...this.decks.keys()],
    }
  }
  signal(event: Signal) {
    for (const wc of this.windows.keys()) if (!wc.isDestroyed()) wc.send('signal', event)
  }
  private publish() {
    const top = this.panelsOnTop()
    for (const [wc, surface] of this.windows) {
      const { win, panel, deck } = surface
      // Closing a deleted deck can synchronously close its editors. Do not
      // publish an intermediate snapshot with a missing active deck.
      if (win.isDestroyed() || wc.isDestroyed() || !this.state.decks.some((d) => d.id === deck)) continue
      const pinned = panel ? top : this.onTop(deck)
      if (win.isAlwaysOnTop() !== pinned) win.setAlwaysOnTop(pinned)
      wc.send('snapshot', this.snapshot(surface))
    }
  }
  private bind(surface: Surface, id: string) {
    this.positions.remember(surface.deck, surface.placement!.position())
    this.decks.delete(surface.deck)
    surface.views?.clear()
    surface.deck = id
    this.decks.set(id, surface)
  }
  async navigate(sender: Surface, id: string, separate: boolean) {
    if (this.quitting || !this.state.decks.some((d) => d.id === id)) return
    const existing = this.decks.get(id)
    if (existing) return this.raise(existing.win)
    const current = this.decks.get(sender.deck)
    if (separate || !current) {
      const loading = this.createDeck(id, sender.win)
      this.publish()
      await loading
    } else {
      this.persist({ ...this.state, active: id })
      this.bind(current, id)
      this.publish()
      this.raise(current.win)
    }
    this.record()
    this.warmComposer()
  }
  private warmComposer() {
    if (this.quitting) return
    const current = this.decks.get(this.state.active) ?? this.decks.values().next().value
    const draft = this.panels.get('compose')
    const { prefs, profiles, decks } = this.state
    if (!current || (draft && !draft.warm)) return
    if (!prefs.warm || prefs.outsideCompose || !profiles.length) {
      draft?.win.close()
      return
    }
    const deck = decks.find((d) => d.id === current.deck)!
    const profile = (!prefs.reset && deck.lastPoster) || deck.primary
    if (draft?.panel?.mode === 'compose' && draft.panel.profile === profile) return
    void this.panel(current, { mode: 'compose', profile, primary: deck.primary, deck: deck.id }, true)
  }
  async panel(sender: Surface, panel: Panel, warm = false) {
    if (this.quitting) return
    const deck = sender.deck
    const id = this.panelId(panel, deck)
    const existing = this.panels.get(id)
    if (existing) {
      // Reopening a composer or login brings the current draft/flow forward.
      if (
        existing === sender ||
        existing.warm ||
        ['settings', 'decks', 'detail', 'picture', 'search'].includes(panel.mode)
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
    const parent = panel.mode === 'login' ? this.panels.get('settings')?.win : undefined
    const win = localWindow({
      ...panelBounds(panel.mode, parent ?? sender.win, this.panels.size),
      frame: false,
      modal: false,
      parent,
      show: false,
      alwaysOnTop: this.panelsOnTop(),
    })
    const surface: Surface = { win, deck, panel, warm }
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
  async sync(sender: Surface, layout: Layout) {
    if (!sender.views || sender.deck !== layout.deck) return
    const { profiles, decks, prefs } = this.state
    const deck = decks.find((d) => d.id === sender.deck)
    if (!deck) return
    // Ignore a layout queued before an account, column or deck was removed.
    const mounts = layout.mounts.filter((m) => {
      if (m.mode === 'login') return sender.panel?.mode === 'login' && m.profile === sender.panel.profile.id
      if (!profiles.some((p) => p.id === m.profile)) return false
      if (sender.panel) return m.mode === sender.panel.mode && m.key === sender.panel.mode
      return m.mode === 'column'
        ? deck.columns.some((c) => c.id === m.key && c.profile === m.profile)
        : m.key === 'quick' && m.mode === 'search'
    })
    const watched = new Set<string>()
    for (const current of decks) {
      if (!this.decks.has(current.id)) continue
      for (const column of current.columns)
        if (column.kind === 'notifications' && column.refreshSeconds > 0) watched.add(column.profile)
    }
    await sender.views.sync({
      ...layout,
      mounts,
      prefs,
      watched,
      busy: !sender.panel && this.panels.has(deck.id + '/search'),
    })
  }
  private save(next: State) {
    const before = this.state
    this.persist(next)
    if (before.prefs.theme !== next.prefs.theme) nativeTheme.themeSource = next.prefs.theme
    for (const p of before.profiles)
      if (!next.profiles.some((a) => a.id === p.id)) {
        this.clear(this.sessions.forget(p.id))
        for (const key of Object.keys(this.avatars)) if (key.startsWith(p.id + '/')) delete this.avatars[key]
      }
    for (const [id, surface] of this.decks) {
      if (next.decks.some((d) => d.id === id)) continue
      if (this.decks.size === 1) this.bind(surface, next.active)
      else surface.win.close()
    }
    for (const child of this.panels.values()) {
      if (next.decks.some((d) => d.id === child.deck)) continue
      if (scoped(child.panel!)) child.win.close()
      else child.deck = next.active
    }
  }
  change(sender: Surface, deck: string, change: Change) {
    if (this.quitting || sender.deck !== deck) return false
    this.save(applyChange(this.state, deck, change))
    this.publish()
    if (change.type === 'remove-deck') this.record()
    this.warmComposer()
    const column =
      change.type === 'add-column'
        ? change.column.id
        : change.type === 'move-column' || (change.type === 'edit-column' && sender.panel)
          ? change.id
          : ''
    if (column) this.decks.get(deck)?.win.webContents.send('signal', { type: 'reveal-column', key: column })
    return true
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
