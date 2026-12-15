import { WebContentsView, type WebContents } from 'electron'
import path from 'node:path'
import { isHandle } from '@timelinedeck/core/model'

// Keep profile previews and region checks in the requesting login. These
// offscreen pages cannot navigate elsewhere, open popups or play audio.
export function accountPage(source: WebContents, url: string, channel: string, receive: (text: string) => void) {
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
  const wc = view.webContents
  const timeout = setTimeout(() => wc.close(), 12000)
  wc.once('destroyed', () => clearTimeout(timeout))
  wc.setAudioMuted(true)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-redirect', (e, destination) => {
    if (destination.toLowerCase() !== url) e.preventDefault()
  })
  wc.on('ipc-message', (event, name, value) => {
    if (name !== channel || event.senderFrame !== wc.mainFrame || wc.getURL().toLowerCase() !== url) return
    if (typeof value === 'string' && value.length <= 1024) receive(value)
    wc.close()
  })
  void wc.loadURL(url).catch(() => {
    if (!wc.isDestroyed()) wc.close()
  })
  return view
}

export function accountRetryAt(status: number, headers?: Record<string, string[]>) {
  const header = (name: string) =>
    Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1][0]
  if (status !== 429 && header('x-rate-limit-remaining') !== '0') return
  const reset = Number(header('x-rate-limit-reset')) * 1000
  return reset > Date.now() ? reset : Date.now() + 15 * 60000
}

// At most one hovered author across all decks. Never prefetch a feed.
export class ProfilePreviews {
  private visit?: { source: WebContents; view: WebContentsView; profile: string }
  private cache = new Map<string, { text: string; until: number }>()
  private cooldown = new Map<string, number>()

  cancel(source: WebContents) {
    if (this.visit?.source !== source) return
    const { view } = this.visit
    this.visit = undefined
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }
  forget(profile: string) {
    if (this.visit?.profile === profile) this.cancel(this.visit.source)
    for (const key of this.cache.keys()) if (key.startsWith(profile + '/')) this.cache.delete(key)
    this.cooldown.delete(profile)
  }
  response(id: number | undefined, status: number, headers?: Record<string, string[]>) {
    const visit = this.visit
    if (!visit || visit.view.webContents.id !== id) return
    const until = accountRetryAt(status, headers)
    if (until) this.cooldown.set(visit.profile, until)
  }
  show(source: WebContents, profile: string, handle: string) {
    if (!isHandle(handle)) return
    const key = profile + '/' + handle
    const cached = this.cache.get(key)
    if (this.visit) this.cancel(this.visit.source)
    if (cached && cached.until > Date.now()) return source.send('profile-preview', handle, cached.text)
    if ((this.cooldown.get(profile) ?? 0) > Date.now()) return
    const view = accountPage(source, 'https://x.com/' + handle, 'profile-text', (text) => {
      if (this.visit?.view !== view || source.isDestroyed()) return
      if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!)
      this.cache.set(key, { text, until: Date.now() + 5 * 60000 })
      source.send('profile-preview', handle, text)
    })
    this.visit = { source, profile, view }
    view.webContents.once('destroyed', () => {
      if (this.visit?.view === view) this.visit = undefined
    })
  }
}
