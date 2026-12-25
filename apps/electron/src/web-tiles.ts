import { session, View, WebContentsView, type BrowserWindow, type Session } from 'electron'
import path from 'node:path'
import {
  webUrl,
  type Language,
  type Box,
  type Mount,
  type PostMenuTarget,
  type Signal,
  type WebNavigation,
} from '@timelinedeck/core/model'
import type { ViewLayout } from '@timelinedeck/core/layout'
import type { LinkDestination } from '@timelinedeck/core/workspace'
import { clipView } from './view-bounds'
import { installToolbar, trackToolbar } from './toolbar'
import { trackEditMenu } from './menus'
import { handleDownload, trackDownloads } from './downloads'

type WebTile = {
  owner: WebTiles
  profile: string
  actions?: ReturnType<typeof trackToolbar>
  view: WebContentsView
  host: View
  requested: string
  blockNewWindows: boolean
  reloadIntervalMs: number
  nextReloadAt: number
  failedUrl?: string
}

export function browsingSession(language: () => Language) {
  const isolated = session.fromPartition('persist:web-tiles')
  installToolbar(isolated)
  isolated.setPermissionCheckHandler(() => false)
  isolated.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  isolated.on('will-download', (event, item, wc) => handleDownload(event, item, wc, language()))
  return isolated
}

export function trackShift(wc: Electron.WebContents) {
  let shift = false
  wc.ipc.on('web-shift', (_, down) => {
    shift = down === true
  })
  wc.on('blur', () => {
    shift = false
  })
  wc.on('before-input-event', (_, input) => {
    shift = input.key === 'Shift' ? input.type !== 'keyUp' : input.shift
  })
  return () => shift
}

export class WebTiles {
  private tiles = new Map<string, WebTile>()

  constructor(
    private win: BrowserWindow,
    private open: (url: string, profile?: string, destination?: LinkDestination) => Promise<boolean>,
    private menu: (target: PostMenuTarget, key: string, point: Electron.Point) => void,
    private english: () => boolean,
    private readonly fullscreenKey: (event: Electron.Event, input: Electron.Input) => void,
  ) {}

  private signal(key: string, type: string, value?: string) {
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed())
      this.win.webContents.send('signal', { key, type, value } satisfies Signal)
  }

  private report(key: string, tile: WebTile) {
    const wc = tile.view.webContents
    if (wc.isDestroyed() || this.tiles.get(key) !== tile) return
    const history = wc.navigationHistory
    const state: WebNavigation = {
      url: tile.failedUrl || webUrl(wc.getURL())?.href || tile.requested,
      back: history.canGoBack(),
      forward: history.canGoForward(),
      failed: !!tile.failedUrl,
      actions: tile.actions?.(),
    }
    this.signal(key, 'web-navigation', JSON.stringify(state))
  }

  private create(key: string, profile: string, session: Session) {
    const view = new WebContentsView({
      webPreferences: {
        session,
        preload: path.join(__dirname, 'web-input.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        webviewTag: false,
        navigateOnDragDrop: false,
      },
    })
    const host = new View()
    host.setVisible(false)
    host.addChildView(view)
    this.win.contentView.addChildView(host)
    const tile: WebTile = {
      owner: this,
      profile,
      view,
      host,
      requested: '',
      blockNewWindows: true,
      reloadIntervalMs: 0,
      nextReloadAt: 0,
    }
    this.tiles.set(key, tile)
    WebTiles.observe(key, tile)
    return tile
  }

  private static observe(key: string, tile: WebTile) {
    const wc = tile.view.webContents
    tile.actions = trackToolbar(wc, () => tile.owner.report(key, tile))
    trackDownloads(wc, () => tile.owner.win)
    const shift = trackShift(wc)
    wc.setWindowOpenHandler(({ url, referrer, postBody }) => {
      if (!webUrl(url)) return { action: 'deny' }
      if (shift()) void tile.owner.open(url, undefined, { type: 'preferred', shift: true, tile: key })
      else if (!tile.blockNewWindows) void tile.owner.open(url, undefined, { type: 'preferred', tile: key })
      else {
        const boundary = postBody?.boundary ? '; boundary=' + postBody.boundary : ''
        void wc
          .loadURL(url, {
            httpReferrer: referrer,
            postData: postBody?.data,
            extraHeaders: postBody ? 'Content-Type: ' + postBody.contentType + boundary : undefined,
          })
          .catch(() => {})
      }
      return { action: 'deny' }
    })
    const allowWeb = (event: Electron.Event<{ url: string; isMainFrame: boolean }>) => {
      if (event.isMainFrame && !webUrl(event.url)) event.preventDefault()
    }
    wc.on('will-frame-navigate', allowWeb)
    wc.on('will-redirect', (event) => {
      allowWeb(event)
      if (event.isMainFrame && !webUrl(event.url)) {
        tile.failedUrl = tile.requested
        tile.owner.report(key, tile)
      }
    })
    wc.on('context-menu', (_event, { linkURL, selectionText, mediaType, srcURL, isEditable, x, y }) => {
      if (isEditable) return
      tile.owner.menu(
        { link: linkURL, text: selectionText, image: mediaType === 'image' ? srcURL : undefined },
        key,
        { x, y },
      )
    })
    trackEditMenu(
      wc,
      () => tile.owner.win,
      () => tile.owner.english(),
    )
    const navigated = () => {
      tile.failedUrl = undefined
      tile.owner.report(key, tile)
    }
    wc.on('did-navigate', navigated)
    wc.on('did-navigate-in-page', (_event, _url, main) => {
      if (main) navigated()
    })
    wc.on('did-finish-load', () => {
      tile.nextReloadAt = performance.now() + tile.reloadIntervalMs
    })
    wc.on('did-stop-loading', () => tile.owner.report(key, tile))
    wc.on('did-fail-load', (_event, code, _msg, url, main) => {
      if (!main || code === -3) return
      tile.failedUrl = webUrl(url)?.href || tile.requested
      tile.owner.report(key, tile)
    })
    wc.on('focus', () => tile.owner.signal(key, 'focus'))
    wc.on('before-input-event', (event, input) => {
      tile.owner.fullscreenKey(event, input)
      if (input.key === 'Control' && !input.isAutoRepeat)
        tile.owner.signal(key, 'tile-numbers', input.type === 'keyUp' ? '0' : '1')
      if (input.type !== 'keyDown' || input.alt || input.isComposing) return
      if ((input.control || input.meta) && /^[1-9]$/.test(input.key)) {
        event.preventDefault()
        tile.owner.signal(key, 'key', input.key)
      }
    })
  }

  transfer(key: string, target: WebTiles) {
    const tile = this.tiles.get(key)
    if (!tile) return false
    this.tiles.delete(key)
    tile.host.setVisible(false)
    this.win.contentView.removeChildView(tile.host)
    tile.owner = target
    target.tiles.set(key, tile)
    target.win.contentView.addChildView(tile.host)
    return true
  }

  contents(key: string) {
    return this.tiles.get(key)?.view.webContents
  }

  navigate(key: string, url: string) {
    const tile = this.tiles.get(key)
    if (!tile || !webUrl(url)) return
    const wc = tile.view.webContents
    tile.requested = url
    tile.failedUrl = undefined
    if (!wc.isDestroyed()) void wc.loadURL(url).catch(() => {})
  }

  sync({ mounts, left }: ViewLayout, arriving: ReadonlySet<string>, sessions: ReadonlyMap<string, Session>) {
    const web = mounts.filter((m) => m.mode === 'web' && m.url && sessions.has(m.profile))
    for (const [key, tile] of this.tiles)
      if (!web.some((m) => m.key === key && m.profile === tile.profile)) this.remove(key)
    for (const spec of web) {
      const session = sessions.get(spec.profile)!
      const tile = this.tiles.get(spec.key) ?? this.create(spec.key, spec.profile, session)
      tile.blockNewWindows = spec.blockNewWindows ?? true
      const interval = spec.display.refreshSeconds * 1000
      if (tile.reloadIntervalMs !== interval) {
        tile.reloadIntervalMs = interval
        tile.nextReloadAt = performance.now() + interval
      }
      if (spec.url !== tile.requested) this.navigate(spec.key, spec.url)
      if (arriving.has(spec.key)) this.report(spec.key, tile)
      this.position(spec.box, left, tile)
    }
  }

  refresh(exposed: (box: Box) => boolean) {
    const now = performance.now()
    for (const [key, tile] of this.tiles) {
      if (
        !tile.reloadIntervalMs ||
        now < tile.nextReloadAt ||
        !tile.host.getVisible() ||
        !exposed(tile.host.getBounds())
      )
        continue
      const wc = tile.view.webContents
      if (wc.isDestroyed() || wc.isLoadingMainFrame()) continue
      tile.nextReloadAt = now + tile.reloadIntervalMs
      this.command(key, 'reload')
    }
  }

  private position(box: Mount['box'], left: number, { host, view }: WebTile) {
    const clip = box && clipView(box, left, this.win.getContentSize())
    if (box && clip) {
      host.setBounds(clip)
      view.setBounds({ x: box.x - clip.x, y: box.y - clip.y, width: box.width, height: box.height })
    }
    host.setVisible(!!clip)
  }

  activateAt(x: number, y: number, shouldActivate: (box: Box) => boolean) {
    for (const [key, { host, view }] of this.tiles) {
      if (!host.getVisible()) continue
      const box = host.getBounds()
      if (x < box.x || x >= box.x + box.width || y < box.y || y >= box.y + box.height) continue
      if (!shouldActivate(box)) return false
      setImmediate(() => {
        if (this.tiles.has(key) && host.getVisible() && !view.webContents.isDestroyed()) view.webContents.focus()
      })
      return true
    }
    return false
  }

  command(key: string, action: string) {
    const tile = this.tiles.get(key)
    if (!tile) return false
    const wc = tile.view.webContents
    if (wc.isDestroyed()) return true
    const history = wc.navigationHistory
    if (action === 'back' && history.canGoBack()) history.goBack()
    else if (action === 'forward' && history.canGoForward()) history.goForward()
    else if (action === 'focus') wc.focus()
    else if (action === 'reload') {
      if (tile.failedUrl) void wc.loadURL(tile.failedUrl).catch(() => {})
      else wc.reload()
    } else if (action === 'web-external') {
      const url = tile.failedUrl || webUrl(wc.getURL())?.href || tile.requested
      if (url) void this.open(url, undefined, { type: 'external' })
    }
    return true
  }

  private remove(key: string) {
    const { host, view } = this.tiles.get(key)!
    this.tiles.delete(key)
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(host)
    if (!view.webContents.isDestroyed()) view.webContents.close()
  }

  forget(profile: string) {
    for (const [key, tile] of this.tiles) if (tile.profile === profile) this.remove(key)
  }

  clear() {
    for (const key of this.tiles.keys()) this.remove(key)
  }
}
