import { BrowserWindow, WebContentsView, type WebContents, type WebPreferences } from 'electron'
import path from 'node:path'
import { isHandle } from '@timelinedeck/core/model'
import type { ProfileAction, ProfilePreview } from '@timelinedeck/core/layout'

// Keep profile previews and region checks in the requesting login. These
// offscreen pages cannot navigate elsewhere, open popups or play audio.
export function accountPage(
  source: WebContents,
  url: string,
  ...handler:
    | [channel: 'account-region', receive: (text: string) => void]
    | [channel: 'profile-preview', receive: (preview: ProfilePreview) => void]
) {
  const webPreferences: WebPreferences = {
    session: source.session,
    // X only inserts the profile photo once the page has painted.
    offscreen: handler[0] === 'profile-preview',
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    preload: path.join(__dirname, 'about.cjs'),
  }
  const size = { width: 800, height: 600 }
  // On Windows, native menus crash when Electron checks focus on an unattached offscreen view.
  const view =
    process.platform === 'win32' && webPreferences.offscreen
      ? new BrowserWindow({ ...size, show: false, focusable: false, skipTaskbar: true, webPreferences })
      : new WebContentsView({ webPreferences })
  if (view instanceof WebContentsView) view.setBounds({ x: 0, y: 0, ...size })
  const wc = view.webContents
  const page = {
    wc,
    close() {
      if (wc.isDestroyed()) return
      if (view instanceof BrowserWindow) view.destroy()
      else wc.close()
    },
    timedOut: false,
    timeout: setTimeout(() => {
      page.timedOut = wc.getURL().toLowerCase() === url
      page.close()
    }, 12000),
  }
  wc.once('destroyed', () => clearTimeout(page.timeout))
  wc.setAudioMuted(true)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-redirect', (e, destination) => {
    if (destination.toLowerCase() !== url) e.preventDefault()
  })
  wc.on('ipc-message', (event, name, value) => {
    const [channel, receive] = handler
    if (name !== channel || event.senderFrame !== wc.mainFrame || wc.getURL().toLowerCase() !== url) return
    if (channel === 'account-region') {
      if (typeof value === 'string' && value.length <= 1024) receive(value)
      page.close()
    } else if (
      typeof value?.text === 'string' &&
      value.text.length <= 600 &&
      [undefined, 'follow', 'unfollow', 'pending'].includes(value.action)
    ) {
      const counts = typeof value.counts === 'string' ? value.counts.slice(0, 120) : undefined
      const label = typeof value.label === 'string' ? value.label.slice(0, 100) : undefined
      const image =
        typeof value.image === 'string' &&
        value.image.length <= 1024 &&
        value.image.startsWith('https://pbs.twimg.com/profile_images/')
          ? value.image
          : undefined
      receive({ text: value.text, counts, label, image, action: value.action, partial: value.partial === true })
    }
  })
  void wc.loadURL(url).catch(page.close)
  return page
}

export function accountRetryAt(status: number, headers?: Record<string, string[]>) {
  const header = (name: string) =>
    Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === name)?.[1][0]
  if (status !== 429 && header('x-rate-limit-remaining') !== '0') return
  const reset = Number(header('x-rate-limit-reset')) * 1000
  return reset > Date.now() ? reset : Date.now() + 15 * 60000
}

type Visit = {
  source: WebContents
  profile: string
  handle: string
  page?: ReturnType<typeof accountPage>
  preview?: ProfilePreview
  pending?: { action: ProfileAction; submitted: boolean }
}

// At most one hovered author across all decks. Never prefetch a feed.
export class ProfilePreviews {
  private visit?: Visit
  private changes = new Set<Visit>()
  private cache = new Map<string, { preview: ProfilePreview; until: number }>()
  private cooldown = new Map<string, number>()

  cancel(source: WebContents) {
    if (this.visit?.source !== source) return
    const visit = this.visit
    this.visit = undefined
    if (!this.changes.has(visit)) visit.page?.close()
  }
  forget(profile: string) {
    if (this.visit?.profile === profile) this.cancel(this.visit.source)
    for (const visit of this.changes) {
      if (visit.profile !== profile) continue
      this.changes.delete(visit)
      visit.page?.close()
    }
    for (const key of this.cache.keys()) if (key.startsWith(profile + '/')) this.cache.delete(key)
    for (const key of this.cooldown.keys()) if (key.startsWith(profile + '/')) this.cooldown.delete(key)
    this.cooldown.delete(profile)
  }
  private requestProfile(id: number | undefined) {
    if (id === undefined) return
    if (this.visit?.page?.wc.id === id) return this.visit.profile
    for (const visit of this.changes) if (visit.page?.wc.id === id) return visit.profile
  }
  private auxiliaryKey(
    profile: string,
    request: Pick<Electron.OnBeforeRequestListenerDetails, 'url' | 'resourceType'>,
  ) {
    if (request.resourceType === 'mainFrame') return
    const path = new URL(request.url).pathname
    const operation = path.match(/\/graphql\/[^/]+\/(\w+)\/?$/)?.[1]
    if (operation === 'UserByScreenName' || operation === 'UserByRestId' || path.includes('/friendships/')) return
    return profile + '/' + (operation ?? request.resourceType)
  }
  limited(request: Electron.OnBeforeRequestListenerDetails) {
    const profile = this.requestProfile(request.webContentsId)
    if (!profile) return false
    const key = this.auxiliaryKey(profile, request)
    return !!key && (this.cooldown.get(key) ?? 0) > Date.now()
  }
  response(details: Electron.OnResponseStartedListenerDetails) {
    if (details.fromCache) return
    const profile = this.requestProfile(details.webContentsId)
    if (!profile) return
    const until = accountRetryAt(details.statusCode, details.responseHeaders)
    if (!until) return
    const key = this.auxiliaryKey(profile, details) ?? profile
    this.cooldown.set(key, Math.max(until, this.cooldown.get(key) ?? 0))
  }
  show(source: WebContents, profile: string, handle: string) {
    if (!isHandle(handle)) return
    const key = profile + '/' + handle
    const cached = this.cache.get(key)
    if (this.visit) this.cancel(this.visit.source)
    const visit: Visit = { source, profile, handle }
    this.visit = visit
    if (cached && cached.until > Date.now()) {
      visit.preview = cached.preview
      return source.send('profile-preview', handle, cached.preview)
    }
    this.load(visit)
  }
  act(source: WebContents, handle: string, action: ProfileAction) {
    const visit = this.visit
    if (visit?.source !== source || visit.handle !== handle) return source.send('profile-preview', handle)
    if (visit.pending) return
    if (visit.preview?.action !== action) return source.send('profile-preview', handle, visit.preview)
    if ((this.cooldown.get(visit.profile) ?? 0) > Date.now()) return source.send('profile-preview', handle)
    this.cache.delete(visit.profile + '/' + handle)
    this.changes.add(visit)
    visit.pending = { action, submitted: false }
    if (!visit.page) return this.load(visit)
    this.submit(visit)
  }
  private submit(visit: Visit) {
    if (!visit.page || !visit.pending) return
    visit.pending.submitted = true
    visit.page.timeout.refresh()
    visit.page.wc.send('profile-action', visit.pending.action)
  }
  private load(visit: Visit, retryOnTimeout = true) {
    const { source, profile, handle } = visit
    if ((this.cooldown.get(profile) ?? 0) > Date.now()) return source.send('profile-preview', handle)
    const key = profile + '/' + handle
    const page = accountPage(source, 'https://x.com/' + handle, 'profile-preview', (preview: ProfilePreview) => {
      if (this.visit !== visit && !this.changes.has(visit)) return
      const { action } = preview
      if (visit.pending) {
        if (!action) return
        if (action === visit.pending.action) {
          if (!visit.pending.submitted) this.submit(visit)
          return
        }
        visit.pending = undefined
      }
      if (this.visit !== visit || source.isDestroyed()) return
      visit.preview = preview
      if (preview.partial || !action) this.cache.delete(key)
      else if (!this.changes.has(visit)) {
        if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!)
        this.cache.set(key, { preview, until: Date.now() + 5 * 60000 })
      }
      source.send('profile-preview', handle, visit.preview)
    })
    visit.page = page
    page.wc.once('destroyed', () => {
      this.changes.delete(visit)
      if (this.visit !== visit || source.isDestroyed()) return
      visit.page = undefined
      if (!visit.preview && !visit.pending && page.timedOut && retryOnTimeout) return this.load(visit, false)
      if (!visit.preview || visit.pending) source.send('profile-preview', handle)
    })
  }
}
