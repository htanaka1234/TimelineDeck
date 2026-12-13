import { WebContentsView, type WebContents } from 'electron'
import path from 'node:path'
import { isHandle } from './model'
import { filterNames } from './filters'

type Watch = { profile: string; handles: string[] }
type Result = { code: string; expires: number }
type Visit = { profile: string; handle: string; view: WebContentsView }

// Only visible, opted-in columns may request About pages. One lookup at a
// time across all windows, with separate in-memory results for each login.
export class Regions {
  private watches = new Map<WebContents, Watch>()
  private results = new Map<string, Result>()
  private cooldown = new Map<string, number>()
  private timer?: NodeJS.Timeout
  private visit?: Visit
  private next = 0

  watch(wc: WebContents, profile: string, handles: unknown) {
    if (!Array.isArray(handles)) return
    const authors = [...new Set(handles.filter((h) => typeof h === 'string' && isHandle(h)).slice(0, 40))]
    if (!authors.length) return this.unwatch(wc)
    this.watches.set(wc, { profile, handles: authors })
    const cached: Record<string, string> = Object.create(null)
    for (const handle of authors) {
      const result = this.results.get(profile + '/' + handle)
      if (result && result.expires > Date.now()) cached[handle] = result.code
    }
    if (Object.keys(cached).length) wc.send('author-regions', cached)
    this.schedule()
  }

  unwatch(wc: WebContents) {
    if (this.watches.delete(wc)) this.schedule()
  }

  forget(profile: string) {
    for (const key of this.results.keys()) if (key.startsWith(profile + '/')) this.results.delete(key)
    this.cooldown.delete(profile)
  }

  // Use the reset advertised by X. Do not keep probing while limited.
  response(id: number | undefined, status: number, headers?: Record<string, string[]>) {
    const current = this.visit
    if (!current || current.view.webContents.id !== id) return
    const header = (name: string) => Object.entries(headers ?? {}).find(([k]) => k.toLowerCase() === name)?.[1][0]
    if (status !== 429 && header('x-rate-limit-remaining') !== '0') return
    const until = Number(header('x-rate-limit-reset')) * 1000
    this.cooldown.set(current.profile, until > Date.now() ? until : Date.now() + 15 * 60000)
  }

  private schedule() {
    clearTimeout(this.timer)
    const visit = this.visit
    if (visit) {
      if (![...this.watches.values()].some((w) => w.profile === visit.profile && w.handles.includes(visit.handle)))
        visit.view.webContents.close()
      return
    }
    let due = Infinity
    const now = Date.now()
    for (const [wc, { profile, handles }] of this.watches) {
      if (wc.isDestroyed()) {
        this.watches.delete(wc)
        continue
      }
      for (const handle of handles) {
        const result = this.results.get(profile + '/' + handle)
        const time = Math.max(this.next, this.cooldown.get(profile) ?? 0, result?.expires ?? 0)
        if (time <= now) {
          // Give another visible column the next turn on a busy timeline.
          this.watches.delete(wc)
          this.watches.set(wc, { profile, handles })
          return this.start(wc, profile, handle)
        }
        due = Math.min(due, time)
      }
    }
    if (Number.isFinite(due)) this.timer = setTimeout(() => this.schedule(), Math.min(3600000, due - now))
  }

  private start(source: WebContents, profile: string, handle: string) {
    const view = new WebContentsView({
      webPreferences: {
        session: source.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        preload: path.join(__dirname, 'about.cjs'),
      },
    })
    view.setBounds({ x: 0, y: 0, width: 800, height: 600 })
    this.visit = { profile, handle, view }
    this.next = Date.now() + 2000
    const wc = view.webContents
    const url = 'https://x.com/' + handle + '/about'
    const timeout = setTimeout(() => wc.close(), 12000)
    let code = 'unknown'
    wc.setAudioMuted(true)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.on('will-redirect', (e, destination) => {
      if (destination.toLowerCase() !== url) e.preventDefault()
    })
    wc.on('ipc-message', (event, channel, value) => {
      if (channel !== 'account-region' || event.senderFrame !== wc.mainFrame || wc.getURL().toLowerCase() !== url)
        return
      if (filterNames('regions', true).has(value)) code = value
      wc.close()
    })
    wc.once('destroyed', () => {
      clearTimeout(timeout)
      this.visit = undefined
      let used = false
      for (const [target, watch] of this.watches) {
        if (target.isDestroyed() || watch.profile !== profile || !watch.handles.includes(handle)) continue
        target.send('author-regions', { [handle]: code })
        used = true
      }
      if (used) {
        const key = profile + '/' + handle
        this.results.delete(key)
        if (this.results.size >= 2048) this.results.delete(this.results.keys().next().value!)
        this.results.set(key, { code, expires: Date.now() + (code === 'unknown' ? 15 : 360) * 60000 })
      }
      this.schedule()
    })
    void wc.loadURL(url).catch(() => {
      if (!wc.isDestroyed()) wc.close()
    })
  }
}
