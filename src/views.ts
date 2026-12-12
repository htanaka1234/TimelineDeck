import { BrowserWindow, ipcMain, session, View, WebContentsView, type WebContents } from 'electron'
import path from 'node:path'
import { isHandle, validId, webUrl, xUrl, type Layout, type Mount, type Signal } from './model'
import { Extensions } from './extensions'

type Pane = {
  spec: Mount
  host: View
  view: WebContentsView
  ready: boolean
  editing: boolean
  failed: boolean
  previous?: string
  composerSeen: boolean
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
export class Views {
  private panes = new Map<string, Pane>()
  private accounts = new Map<string, Promise<void>>()
  private configured = new Set<string>()
  private loginProfile = ''
  private layout?: Layout
  private sequence = 0

  constructor(
    private win: BrowserWindow,
    private extensions: Extensions,
    private open: (url: string) => Promise<boolean>,
    private saveMedia: (format: string, data: unknown) => Promise<string>,
  ) {
    ipcMain.on('guest', (e, type: string, value: string) => {
      const pane = this.find(e.sender)
      if (
        !pane ||
        e.senderFrame !== e.sender.mainFrame ||
        !isXPage(e.sender.getURL()) ||
        typeof value !== 'string' ||
        value.length > 8192
      )
        return
      if (type === 'editing') {
        pane.editing = value === '1'
        this.configure()
      } else if (type === 'identity' && isHandle(value)) this.report(pane, type, value)
      else if (type === 'external' && xUrl(value)) void this.open(xUrl(value))
      else if (type === 'expand') this.report(pane, type, value)
      else if (type === 'prior' || type === 'drop') {
        if (xUrl(value)) this.report(pane, type, xUrl(value))
      } else if (type === 'key' && value === 'reload') this.command(pane.spec.key, value)
      else if (['key', 'focus', 'wheel', 'auto', 'hard'].includes(type)) this.report(pane, type, value)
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
  private report(p: Pane, type: string, value = '') {
    if (!this.win.isDestroyed())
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
      ses.on('will-download', (e) => e.preventDefault())
      ses.setUserAgent(ses.getUserAgent().replace(/\s(?:Electron|my-tweet-deck|MyTweetDeck)\/[^\s]+/gi, ''))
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
  private create(spec: Mount) {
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
    const pane: Pane = { spec, host, view, editing: false, failed: false, ready: false, composerSeen: false }
    this.panes.set(spec.key, pane)
    const fail = (msg: string) => {
      pane.failed = true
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
    wc.on('did-start-loading', () => this.report(pane, 'loading', '1'))
    wc.on('did-stop-loading', () => this.report(pane, 'loading', '0'))
    wc.on('did-start-navigation', (_e, _u, inPlace, main) => {
      if (main && !inPlace) {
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
    wc.on('did-navigate', location)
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
      if (this.layout?.prefs.zoomVideo) this.report(pane, 'expand', '1')
    })
    wc.on('leave-html-full-screen', () => this.report(pane, 'expand', '0'))
    void wc.loadURL(spec.url).catch((err) => {
      if (!wc.isDestroyed() && err.code !== 'ERR_ABORTED') fail(err.code || err.message)
    })
    return pane
  }
  private configure() {
    if (!this.layout) return
    const { prefs, en, busy } = this.layout
    const paused = busy || [...this.panes.values()].some((p) => p.editing)
    for (const p of this.panes.values()) {
      if (!p.ready || p.view.webContents.isDestroyed()) continue
      const { box, ...spec } = p.spec
      const config = { ...spec, prefs, en, busy: paused }
      const encoded = JSON.stringify(config)
      if (p.previous !== encoded) {
        p.previous = encoded
        p.view.webContents.send('config', config)
      }
    }
  }
  private position(p: Pane) {
    const b = p.spec.box
    if (!b || p.failed) {
      p.host.setVisible(false)
      return
    }
    const [width, height] = this.win.getContentSize()
    const left = Math.max(p.spec.mode === 'column' ? this.layout!.left : 0, b.x)
    const visible = Math.min(b.x + b.width, width) - left
    if (visible <= 0 || b.y < 0 || b.y >= height || b.height <= 0) {
      p.host.setVisible(false)
      return
    }
    p.host.setBounds({ x: left, y: b.y, width: visible, height: Math.min(height - b.y, b.height) })
    p.view.setBounds({ x: b.x - left, y: 0, width: b.width, height: b.height })
    p.host.setVisible(true)
  }
  async sync(data: Layout) {
    const ticket = ++this.sequence
    const mounts = data.mounts.filter((m) => validId(m.profile) && isXPage(m.url))
    await Promise.all(mounts.map((m) => this.prepare(m.profile, m.mode === 'login')))
    if (ticket !== this.sequence || this.win.isDestroyed()) return
    this.layout = data
    for (const [key, p] of this.panes) {
      if (!mounts.some((m) => key === m.key && p.spec.url === m.url && p.spec.profile === m.profile))
        this.remove(key)
    }
    for (const spec of mounts) {
      const existing = this.panes.get(spec.key)
      const pane = existing || this.create(spec)
      const show = !pane.spec.box && !!spec.box
      pane.spec = spec
      this.position(pane)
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
    const p = this.panes.get(key)!
    this.panes.delete(key)
    this.win.contentView.removeChildView(p.host)
    if (!p.view.webContents.isDestroyed()) p.view.webContents.close()
  }
  clear() {
    ++this.sequence
    for (const key of this.panes.keys()) this.remove(key)
  }
  async forget(id: string) {
    ++this.sequence
    for (const [key, p] of this.panes) if (p.spec.profile === id) this.remove(key)
    this.extensions.detach(id)
    this.accounts.delete(id)
    const ses = this.sessionFor(id)
    await ses.clearData()
    await ses.clearCache()
  }
  command(key: string, action: string) {
    const pane = this.panes.get(key)
    if (!pane) return
    const wc = pane.view.webContents
    if (action === 'reload' || action === 'base') {
      this.report(pane, 'error', '')
      if (pane.failed || action === 'base') {
        pane.failed = false
        void wc.loadURL(pane.spec.url).catch(() => {})
      } else wc.reloadIgnoringCache()
    } else if (action === 'back') {
      if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
      else this.command(key, 'base')
    } else if (action === 'focus') wc.focus()
    else wc.send('command', action)
  }
}
