import type { Head } from '@timelinedeck/core/timeline-heads'
import { parseGuestSignal } from '@timelinedeck/core/guest-signals'
import {
  BrowserWindow,
  View,
  WebContentsView,
  type Session,
  type OnBeforeRequestListenerDetails as Request,
} from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { filtersBy, showsRegions } from '@timelinedeck/core/filters'
import type { SharedPosts } from '@timelinedeck/guest/shared-posts'
import type { ProfilePreviews } from './account-pages'
import type { PostMenuTarget } from '@timelinedeck/core/model'
import { isXPage } from '@timelinedeck/core/layout'
import type { Regions } from './regions'
import { route } from './shared-settings'
import { type Mount, type Box } from '@timelinedeck/core/model'
import type { ViewLayout } from '@timelinedeck/core/layout'
import { defaultOperation, type RateLimits } from '@timelinedeck/core/refresh'
import { clipView } from './view-bounds'

const emptyState = '[data-testid=emptyState],[data-testid=empty_state_header_text]'
const source = (name: string) => readFileSync(join(__dirname, 'shared', name), 'utf8')
type Anchor = { scroll: number; items?: { key: string }[]; around?: string[]; missing?: 'time' | 'neighbors' }
export type SharedTransfer = { path: string; position?: Anchor; heads: Head[] }
export const tileIdentity = (m: SharedTile) => JSON.stringify([m.profile, m.key, m.url])
type Run = (wc: Electron.WebContents, code: string) => Promise<any>
const positions: {
  closedGap: (pos: Anchor, ids: string[]) => boolean
  passedListPost: (path: string, key: string, ids: string[]) => boolean
  track: (wc: Electron.WebContents, run: Run, count: number, listen: boolean) => Promise<() => Anchor[]>
} = require(join(__dirname, 'shared', 'position.cjs'))
const align: (wc: Electron.WebContents, run: Run, saved: Anchor[]) => Promise<void> = require(
  join(__dirname, 'shared', 'restart.cjs'),
)

export type SharedTile = Mount & { box: NonNullable<Mount['box']> }

// Each tile has its own viewport, including tiles sharing an official timeline.
export function sharedGroups(
  data: ViewLayout,
  existing = new Set<string>(),
  empty?: ReadonlyMap<string, unknown>,
) {
  if (!data.prefs.sharedSpa) return []
  const groups: SharedTile[][] = []
  const accounts = new Map<string, SharedTile[]>()
  for (const m of data.mounts) {
    const path = route(m)
    if (!m.box || !path || m.expanded || m.snoozedTopics?.length) continue
    if (empty?.has(tileIdentity(m as SharedTile))) continue
    let row = accounts.get(m.profile)
    if (!row) {
      row = []
      accounts.set(m.profile, row)
      groups.push(row)
    }
    row.push(m as SharedTile)
  }
  return groups.filter((row) => row.length > 1 || row.some((m) => existing.has(m.key)))
}

function chromeFor(m: SharedTile) {
  const home = route(m) === '/home'
  return {
    sidebar: m.display.sidebar,
    composer: home && m.display.composer,
    following: home && m.display.homeTab === 'following',
  }
}
export function groupId(tiles: SharedTile[]) {
  return JSON.stringify(tiles.map((m) => [m.key, m.profile, m.url]))
}

// Keep the live editor, including its selection and attachments, in its original renderer.
export function matchGroups(groups: Map<string, SharedTile[]>, pages: Map<string, SharedPage>) {
  const result = new Map<string, SharedPage>()
  const assigned = new Map<SharedPage, string>()
  const choices = new Map<string, SharedPage[]>()
  const priority = new Map<string, number>()
  for (const [id, row] of groups) {
    const exact = pages.get(id)
    const home = row.find((t) => route(t) === '/home')
    const pinned = exact ?? (home && [...pages.values()].find((p) => p.overlap([home])))
    if (pinned) {
      result.set(id, pinned)
      assigned.set(pinned, id)
    }
  }
  for (const [id, row] of groups) {
    if (result.has(id)) continue
    const options = [...pages.values()]
      .filter((p) => !assigned.has(p))
      .map((page) => ({ page, count: page.overlap(row) }))
      .filter((o) => o.count)
      .sort((a, b) => b.count - a.count)
    if (!options.length) continue
    choices.set(
      id,
      options.map((o) => o.page),
    )
    priority.set(id, options[0].count)
  }
  // Allow an earlier match to move to its next choice instead of starting a new SPA.
  function assign(id: string, seen: Set<SharedPage>): boolean {
    const options = choices.get(id)!
    for (const page of [...options.filter((p) => !assigned.has(p)), ...options.filter((p) => assigned.has(p))]) {
      if (seen.has(page)) continue
      seen.add(page)
      const owner = assigned.get(page)
      if (owner && !assign(owner, seen)) continue
      assigned.set(page, id)
      result.set(id, page)
      return true
    }
    return false
  }
  for (const id of [...choices.keys()].sort((a, b) => priority.get(b)! - priority.get(a)!)) assign(id, new Set())
  return result
}

function envelope(boxes: Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x)),
    y = Math.min(...boxes.map((b) => b.y))
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  }
}
function tileGeometry(tiles: SharedTile[], zoom: number) {
  const origin = envelope(tiles.map((t) => t.box))
  return tiles.map(({ box: b }) => {
    const cut = b.clip ?? b
    return [
      b.x - origin.x,
      b.width,
      b.y - origin.y,
      b.height,
      cut.y - b.y,
      b.x + b.width - cut.x - cut.width,
      b.y + b.height - cut.y - cut.height,
      cut.x - b.x,
    ].map((n) => n / zoom)
  })
}

const routeRank = (p: string) =>
  p === '/home'
    ? 0
    : p.startsWith('/i/lists/')
      ? 1
      : p.startsWith('/search')
        ? 2
        : p === '/notifications'
          ? 3
          : p === '/notifications/mentions'
            ? 4
            : 5
const timeout = async <T>(input: Promise<T>, ms: number) => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      input,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Shared page timeout')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export class SharedPage {
  readonly host = new View()
  readonly view: WebContentsView
  private readonly paths: string[]
  private ready = false
  private mounted = false
  private closed = false
  private recovering = false
  private restarted = false
  private recipe?: unknown
  private watch?: NodeJS.Timeout
  private stop?: () => Anchor[]
  private pending = new Set<number>()
  private admitted = new Map<number, number>()
  private deferred = new Set<number>()
  private due: number[] = []
  private polling = false
  private geometry = ''
  private clip?: Box
  private run: Run = async (wc, code) => {
    if (this.closed || wc.isDestroyed() || !wc.getURL().startsWith('https://x.com/'))
      throw Error('Shared page unavailable')
    return wc.executeJavaScript(code)
  }
  private js = (code: string) => this.run(this.view.webContents, code)
  constructor(
    private win: BrowserWindow,
    public tiles: SharedTile[],
    private layout: ViewLayout,
    session: Session,
    private registry: Map<number, SharedPage>,
    private limits: RateLimits,
    private services: {
      regions: Regions
      previews: ProfilePreviews
      menu: (target: PostMenuTarget, spec: SharedTile, view: WebContentsView) => void
      save: (format: string, data: unknown) => Promise<string>
    },
    private paused: () => boolean,
    private exposed: (b: Box) => boolean,
    private fallback: () => void,
    // These tiles have no posts to attach to. The others start again without them.
    private vacate: (empty: number[], records: [string, SharedTransfer][]) => void,
    private open: (url: string) => void,
    transfers: Map<string, SharedTransfer>,
  ) {
    const incoming = tiles.map((m) => transfers.get(tileIdentity(m)))
    this.paths = tiles.map((m, i) => incoming[i]?.path ?? route(m)!)
    this.heads = incoming.map((t) => t?.heads ?? [])
    this.view = new WebContentsView({
      webPreferences: {
        session,
        preload: join(__dirname, 'shared-input.cjs'),
        zoomMode: 'isolated',
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        navigateOnDragDrop: false,
      },
    })
    const wc = this.view.webContents
    registry.set(wc.id, this)
    this.host.addChildView(this.view)
    this.view.setBackgroundColor('#00000000')
    win.contentView.addChildView(this.host, 0)
    this.update(tiles, layout)
    wc.setWindowOpenHandler(({ url }) => {
      this.open(url)
      return { action: 'deny' }
    })
    wc.on('will-navigate', (e, url) => {
      e.preventDefault()
      this.open(url)
    })
    wc.on('render-process-gone', () => this.failure())
    wc.on('unresponsive', () => this.failure())
    wc.on('did-navigate-in-page', (_, url, main) => {
      if (main && this.ready && !this.paths.includes(url.slice('https://x.com'.length))) {
        if (this.quoting && /^https:\/\/x\.com\/\w+\/status\/\d+/.test(url)) return
        if (url.startsWith('https://x.com/search?')) {
          void this.js('paths.indexOf(' + JSON.stringify(url.slice(13)) + ')')
            .then((i) => {
              if (i >= 0 && this.paths[i]?.startsWith('/search?')) this.paths[i] = url.slice(13)
              else this.open(url)
            })
            .catch(() => this.failure())
          return
        }
        this.open(url)
        void this.js('hist.replace(paths[0])').catch(() => this.failure())
      }
    })
    void this.start(
      incoming.some((t) => t?.position?.scroll) ? incoming.map((t) => t?.position ?? { scroll: 0 }) : undefined,
    )
  }
  private signal(type: string, value: string) {
    if (this.closed || this.win.isDestroyed()) return
    for (const m of this.tiles)
      this.win.webContents.send('signal', { type, key: m.key, profile: m.profile, value })
  }
  private incoming = new Map<string, SharedTransfer>()
  async handoff(): Promise<[string, SharedTransfer][]> {
    const tiles = this.tiles
    const paths = this.paths.slice(),
      heads = this.heads
    const saved: Anchor[] = this.ready ? await timeout(this.js('__mixed.snapshot()'), 1500).catch(() => []) : []
    return tiles.map((tile, i) => [
      tileIdentity(tile),
      { position: saved[i], path: paths[i], heads: heads[i] ?? [] },
    ])
  }
  private queued?: { tiles: SharedTile[]; data: ViewLayout }
  private changing = false
  private async leaveEmpty(saved?: Anchor[]) {
    const empty: unknown = await this.js('window.__mixed?.empty').catch(() => undefined)
    if (this.closed || !Array.isArray(empty) || !empty.length) return false
    this.vacate(
      empty,
      this.tiles.map((tile, i) => [
        tileIdentity(tile),
        { position: saved?.[i], path: this.paths[i], heads: this.heads[i] ?? [] },
      ]),
    )
    return true
  }
  overlap(next: SharedTile[]) {
    const current = this.queued?.tiles ?? this.tiles
    if (next[0].profile !== current[0].profile) return 0
    return next.filter((t) => current.some((m) => m.key === t.key && m.url === t.url)).length
  }
  update(tiles: SharedTile[], data: ViewLayout, transfers?: Map<string, SharedTransfer>) {
    if (transfers?.size)
      for (const t of tiles) {
        const key = tileIdentity(t),
          source = transfers.get(key)
        if (source && !this.overlap([t])) this.incoming.set(key, source)
      }
    if (this.changing || this.queued || groupId(tiles) !== groupId(this.tiles)) {
      this.queued = { tiles, data }
      void this.reconcile()
      return
    }
    this.layoutTiles(tiles, data)
  }
  private async reconcile() {
    if (
      !this.ready ||
      this.closed ||
      this.changing ||
      this.polling ||
      this.viewer !== undefined ||
      this.paused() ||
      !this.queued
    )
      return
    this.changing = true
    let reading: Anchor[] | undefined
    try {
      await this.js('__mixed.enqueue(()=>true)')
      await this.idle()
      if (this.closed || !this.ready) return
      const { tiles, data } = this.queued
      this.queued = undefined
      const incoming = tiles.map((t) => this.incoming.get(tileIdentity(t)))
      this.incoming.clear()
      if (groupId(tiles) === groupId(this.tiles)) {
        this.layoutTiles(tiles, data)
        return
      }
      this.cancelPreview()
      const from = tiles.map((t) => this.tiles.findIndex((m) => m.key === t.key && m.url === t.url))
      const current: Anchor[] = await timeout(this.js('__mixed.snapshot()'), 1500).catch(() => [])
      if (this.closed || !this.ready) return
      reading = from.map((j, i) => current[j] ?? incoming[i]?.position ?? { scroll: 0 })
      const paths = tiles.map((t, i) => this.paths[from[i]] ?? incoming[i]?.path ?? route(t)!)
      this.stop?.()
      this.stop = undefined
      this.due = tiles.map((t, i) =>
        this.tiles[from[i]]?.display.refreshSeconds === t.display.refreshSeconds
          ? this.due[from[i]]
          : Date.now() + t.display.refreshSeconds * 1000,
      )
      const options = tiles.map((t, i) => chromeFor(this.tiles[from[i]] ?? t))
      this.heads = from.map((i, j) => this.heads[i] ?? incoming[j]?.heads ?? [])
      this.authors = from.map((i) => this.authors[i] ?? [])
      this.deferred = new Set(from.flatMap((j, i) => (this.deferred.has(j) ? [i] : [])))
      this.paths.splice(0, this.paths.length, ...paths)
      this.tiles = tiles
      this.layout = data
      this.postSettings = ''
      const keys = tiles.map((t) => t.key)
      const geometry = tileGeometry(tiles, (data.prefs.pageZoom ?? 100) / 100)
      const saved = incoming.map((t) => t?.position)
      // Snapshot before Electron resizes the viewport. A responsive breakpoint
      // can change row heights even when the column width is unchanged.
      await this.js('__mixed.restoreTiles=__mixed.preserve(' + JSON.stringify(from) + ');void 0')
      this.layoutTiles(tiles, data, true)
      const primary = paths.findIndex((p) => routeRank(p) === Math.min(...paths.map(routeRank)))
      await timeout(
        this.js(
          '__mixed.reconcile(' + JSON.stringify({ from, paths, keys, options, geometry, primary, saved }) + ')',
        ),
        15000 + 10000 * from.filter((i) => i < 0).length,
      )
      if (this.closed) return
      this.recipe = await this.js('__mixed.recipe()')
      this.chrome = JSON.stringify(options)
      this.geometry = JSON.stringify(geometry)
      this.layoutTiles(tiles, data)
      await this.until('chromeReady() && settled()')
      if (this.closed || !this.ready) return
      this.stop = await positions.track(this.view.webContents, this.run, tiles.length, true)
      this.signal('loading', '0')
    } catch (e) {
      if (!this.closed && !(await this.leaveEmpty(reading)) && !this.closed) {
        console.warn('Shared tile update failed', e)
        this.failure()
      }
    } finally {
      this.changing = false
      if (this.queued && this.ready && !this.closed && this.viewer === undefined && !this.paused())
        void this.reconcile()
    }
  }
  private layoutTiles(tiles: SharedTile[], data: ViewLayout, boundsOnly = false) {
    if (this.ready)
      for (const [i, m] of tiles.entries()) {
        if (this.tiles[i].display.refreshSeconds !== m.display.refreshSeconds)
          this.due[i] = Date.now() + m.display.refreshSeconds * 1000
      }
    this.tiles = tiles
    this.layout = data
    const zoom = (data.prefs.pageZoom ?? 100) / 100
    const box = envelope(tiles.map((t) => t.box))
    const cuts = tiles.map((t) => t.box.clip ?? t.box).filter((b) => b.width > 0 && b.height > 0)
    const clip = cuts.length ? clipView(envelope(cuts), data.left, this.win.getContentSize()) : undefined
    this.clip = clip
    // Chromium needs a non-empty intersection for the initial layout.
    // Clip the host, never the page viewport, until every tile is ready.
    this.host.setBounds(this.ready && clip ? clip : { x: clip?.x ?? 0, y: clip?.y ?? 0, width: 1, height: 1 })
    this.view.setBounds({ ...box, x: box.x - (clip?.x ?? box.x), y: box.y - (clip?.y ?? box.y) })
    this.host.setVisible(!this.ready || !!clip)
    const wc = this.view.webContents
    if (Math.abs(wc.getZoomFactor() - zoom) > 0.001) wc.setZoomFactor(zoom)
    if (boundsOnly) return
    if (this.ready) {
      wc.send('shared-settings', data.prefs.shortcuts, data.prefs.activateOnScroll, [
        (clip ? clip.x - box.x : 0) / zoom,
        (clip?.width ?? box.width) / zoom,
      ])
      if (!clip) this.cancelPreview()
      this.configureChrome()
      this.configurePosts()
      this.watchRegions()
    }
    const geometry = JSON.stringify(tileGeometry(tiles, zoom))
    if (this.ready && geometry !== this.geometry)
      void this.js('window.deckSize(' + geometry + ',true)').catch(() => this.failure())
    this.geometry = geometry
  }
  private async until(expr: string) {
    for (let n = 0; n < 160; n++) {
      if (await this.js(expr)) return
      await wait(50)
    }
    throw Error(
      'Shared timeline not ready: ' +
        expr +
        ' ' +
        (await this.js('[innerWidth,innerHeight,document.querySelectorAll("article").length]')),
    )
  }
  private async idle() {
    for (let n = 0; this.pending.size; n++) {
      if (this.closed || n > 600) throw Error('Timeline wait timeout')
      await wait(20)
    }
  }
  private async start(saved?: Anchor[]) {
    this.view.webContents.setBackgroundThrottling(false)
    this.signal('loading', '1')
    try {
      await timeout(this.boot(saved), 45000 + this.tiles.length * 3000)
      if (this.closed) return
      this.ready = true
      this.layoutTiles(this.tiles, this.layout)
      this.view.webContents.setBackgroundThrottling(true)
      this.signal('error', '')
      this.signal('loading', '0')
      this.due = this.tiles.map((m) => Date.now() + m.display.refreshSeconds * 1000)
      this.stop = await positions.track(this.view.webContents, this.run, this.tiles.length, true)
      this.watch = setInterval(() => void this.tick(), 1000)
      this.recovering = false
      void this.reconcile()
    } catch (error) {
      if (!this.closed && !(await this.leaveEmpty(saved)) && !this.closed) {
        console.warn('Shared SPA unavailable', error)
        this.fallback()
      }
    }
  }
  private heads: Head[][] = []
  private chrome = ''
  private configureChrome() {
    if (this.viewer !== undefined || this.paused()) return
    const next = JSON.stringify(this.tiles.map(chromeFor))
    if (this.chrome === next) return
    this.chrome = next
    void this.js('__mixed.configure(' + next + ')').catch(() => this.failure())
  }
  private postSettings = ''
  private authors: string[][] = []
  private watching = ''
  private configurePosts() {
    const { en, prefs } = this.layout
    const columns = this.tiles.map(({ display }) => ({
      ...display,
      sidebar: false,
      composer: false,
      homeTab: undefined,
    }))
    const ids = new Set(columns.flatMap((c) => c.wordIds ?? []))
    const { siteFont, siteFontFamilies, fontSize, widePostText, hideAds, prior } = prefs
    const settings: SharedPosts = {
      resize: this.tiles.map((m) => !!m.resizeLeft),
      en,
      columns,
      prefs: {
        prior,
        shortcuts: prefs.shortcuts,
        pageZoom: prefs.pageZoom,
        mediaViewer: prefs.mediaViewer,
        download: prefs.download,
        siteFont,
        siteFontFamilies,
        fontSize,
        widePostText,
        hideAds,
        blockedWords: prefs.blockedWords?.filter((w) => ids.has(w.id)),
        allowedWords: prefs.allowedWords?.filter((w) => ids.has(w.id)),
      },
    }
    const next = JSON.stringify(settings)
    if (next === this.postSettings) return
    this.postSettings = next
    this.view.webContents.send('shared-posts', { ...settings, saved: this.heads })
  }
  private watchRegions() {
    const active = this.ready && !this.closed && !this.paused()
    const lists = active
      ? this.tiles.flatMap(({ display: { filter } }, i) =>
          (showsRegions(filter) || filtersBy(filter, 'regions')) &&
          this.visible(i) &&
          Array.isArray(this.authors[i])
            ? [this.authors[i]]
            : [],
        )
      : []
    // Interleave opted-in tiles so one long column cannot monopolize the lookup queue.
    const handles = new Set<string>()
    for (let j = 0; j < 40 && handles.size < 40 && lists.length; j++)
      for (const list of lists) if (list[j]) handles.add(list[j])
    const next = JSON.stringify([...handles])
    if (next === this.watching) return
    this.watching = next
    this.services.regions.watch(this.view.webContents, this.tiles[0].profile, [...handles])
  }
  private failure() {
    if (this.closed) return
    if (!this.ready || this.recovering || this.restarted) {
      this.fallback()
      return
    }
    this.ready = this.mounted = false
    this.cancelPreview()
    this.quoting = false
    this.viewer = undefined
    this.authors = []
    this.postSettings = ''
    this.watchRegions()
    this.recovering = this.restarted = true
    clearInterval(this.watch)
    this.layoutTiles(this.tiles, this.layout)
    this.pending.clear()
    this.admitted.clear()
    this.deferred.clear()
    const saved = this.stop?.()
    this.stop = undefined
    void this.start(saved)
  }
  searchUrls() {
    const edits = new Map<string, string>()
    for (const [i, m] of this.tiles.entries()) {
      const path = this.paths[i]
      if (path.startsWith('/search?') && path !== route(m)) edits.set(m.key, 'https://x.com' + path)
    }
    return edits
  }
  close() {
    if (this.closed) return
    this.closed = true
    clearInterval(this.watch)
    this.stop?.()
    const wc = this.view.webContents
    this.cancelPreview()
    this.services.regions.unwatch(wc)
    this.registry.delete(wc.id)
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(this.host)
    if (!wc.isDestroyed()) wc.close()
  }
  private async boot(saved?: Anchor[]) {
    const wc = this.view.webContents
    const order = this.paths.map((_, i) => i).sort((a, b) => routeRank(this.paths[a]) - routeRank(this.paths[b]))
    await wc.loadURL('https://x.com' + this.paths[order[0]])
    // Let the router measure each temporary feed without painting it over the deck.
    const curtain = await wc.insertCSS('html body:has(main article) { visibility: hidden !important }')
    try {
      await this.mountFeeds(order, saved)
    } finally {
      if (!wc.isDestroyed()) await wc.removeInsertedCSS(curtain)
    }
    await this.until('cols().length===paths.length&&cols().every(c=>c.querySelector("article"))')
    if (saved) {
      await this.js('(' + source('recovery-frame.js') + ')()')
      await align(wc, this.run, saved)
      await this.js('window.finishRecoveryFrames?.();window.confirmReadingPosition?.()')
    }
    await this.until('chromeReady()')
    if (!(await this.js('representatives()'))) throw Error('Missing shared timelines')
  }
  private async mountFeeds(order: number[], saved?: Anchor[]) {
    await this.until('!!document.querySelector(' + JSON.stringify('article time,' + emptyState) + ')')
    if (!(await this.js("!!document.querySelector('article time')"))) {
      await this.js('window.__mixed={empty:[' + order[0] + ']};void 0')
      throw Error('Empty timeline')
    }
    this.chrome = JSON.stringify(this.tiles.map(chromeFor))
    await this.js(
      'window.__deckEnglish=' +
        this.layout.en +
        ';window.__deckPrimary=' +
        order[0] +
        ';window.__deckKeys=' +
        JSON.stringify(this.tiles.map((t) => t.key)) +
        ';window.__deckOptions=' +
        this.chrome +
        ';window.__deckPaths=' +
        JSON.stringify(this.paths) +
        ';window.__componentCache=' +
        JSON.stringify(this.recipe ?? null) +
        ';void 0',
    )
    for (const file of ['mixed-ui.js', 'multi-ui.js', 'discover.js']) await this.js(source(file))
    if (this.paths.includes('/home')) {
      await this.idle()
      await this.until('selectHome()')
      await this.idle()
    }
    await this.until('captureChrome()')
    // Keep temporary routes small until deckSize knows the tile heights.
    const reduced = await this.js('__mixed.reduceBuffer(1,true)')
    if (this.paths.some((p) => p.startsWith('/notifications'))) await this.js('__mixed.badges()')
    const empty: number[] = []
    for (const i of order) {
      await this.idle()
      if (i !== order[0]) {
        if (await this.js('__mixed.duplicate(' + i + ')')) continue
        if (this.paths[i] === '/home') {
          await this.until('selectHome(' + i + ')')
          await this.idle()
        } else await this.js('hist.push(paths[' + i + '])')
      }
      await this.until(
        '!!(' +
          (saved && i !== order[0] ? '__mixed.rebind(' + i + ')||' : '') +
          'capture(' +
          i +
          ')||vacant(' +
          i +
          '))',
      )
      if (!(await this.js('!!rows[' + i + ']'))) empty.push(i)
      await this.idle()
    }
    if (empty.length) {
      await this.js('__mixed.empty=' + JSON.stringify(empty) + ';void 0')
      throw Error('Empty timeline')
    }
    if (!this.recipe) this.recipe = await this.js('__mixed.recipe()')
    this.configurePosts()
    this.mounted = true
    if (!reduced) await this.js('__mixed.reduceBuffer(1,true)')
    const staged = saved?.some((pos) => pos?.items?.length) ?? false
    await this.view.webContents.insertCSS('[data-shared-tile] > .col { will-change: transform }')
    await this.js('mount(' + staged + ');window.deckSize(' + this.geometry + ')')
    if (saved && staged) {
      await this.until('currentRoute===location.pathname&&currentQuery===location.search')
      const gaps: number[] = []
      for (const [i, pos] of saved.entries()) {
        const key = pos?.items?.[0]?.key
        if (!key) continue
        const limit = Math.min(6, Math.ceil(pos.scroll / 2000))
        const entries = () => this.js('__mixed.ids(' + i + ')')
        let ids: string[] = await entries()
        for (let n = 0; !ids.includes(key); n++) {
          if (positions.passedListPost(this.paths[i], key, ids)) {
            saved[i] = { scroll: 0, missing: 'time' }
            break
          }
          if (positions.closedGap(pos, ids)) {
            gaps.push(i)
            break
          }
          if (n >= limit) break
          await this.idle()
          await this.js('__mixed.more(' + i + ')')
          const previous = ids.length
          ids = await entries()
          if (ids.length <= previous) break
        }
      }
      await this.idle()
      // Another tile may have loaded the same post at a different rank.
      for (const i of gaps) {
        if (positions.closedGap(saved[i], await this.js('__mixed.ids(' + i + ')')))
          saved[i] = { scroll: 0, missing: 'neighbors' }
      }
      await this.js('showRestoredRows()')
    }
  }
  private async tick() {
    if (this.changing) return
    if (this.queued) {
      await this.reconcile()
      return
    }
    this.watchRegions()
    if (this.preview !== undefined && (this.paused() || !this.visible(this.preview))) this.cancelPreview()
    if (!this.ready || this.closed || this.polling || !this.clip || this.paused()) return
    this.configureChrome()
    this.polling = true
    try {
      const live = await timeout(
        this.js(
          '((columns)=>columns.length===paths.length&&columns.every(c=>c.isConnected)&&!__mixed.error&&rows.every(r=>typeof r.mod.selectEntries==="function")&&paths.slice())(cols())',
        ),
        5000,
      )
      if (!Array.isArray(live)) throw Error('Shared renderer lost')
      if (this.changing || this.queued || !this.ready) return
      // Reusing another tile's search can skip both navigation and the network.
      for (const [i, tile] of this.tiles.entries()) {
        const path = live[i]
        if (
          this.paths[i]?.startsWith('/search?') &&
          path !== this.paths[i] &&
          typeof path === 'string' &&
          path.startsWith('/search?') &&
          route({ ...tile, url: 'https://x.com' + path }) === path
        )
          this.paths[i] = path
      }
      for (const [i, m] of this.tiles.entries()) {
        const seconds = m.display.refreshSeconds
        if (this.viewer === i || this.preview === i) continue
        if (!seconds || this.due[i] > Date.now() || this.layout.busy || this.pending.size || !this.visible(i))
          continue
        if (
          !(await this.js(
            'cols()[' +
              i +
              '].scrollTop<=1&&!cols()[' +
              i +
              '].matches(":hover")&&!document.querySelector("[role=dialog],.deck-compose:focus-within")',
          ))
        )
          continue
        const op =
          defaultOperation(m.url, m.display.homeTab) ??
          (this.paths[i].startsWith('/notifications') ? 'NotificationsTimeline' : 'Bookmarks')
        if (op && !this.limits.take(m.profile + '/' + op, this.view.webContents.id, Date.now())) continue
        this.reschedule(i)
        await timeout(this.js('__mixed.refresh(' + i + ',true,' + (Date.now() - seconds * 1000) + ')'), 15000)
        break
      }
    } catch {
      if (this.ready) this.failure()
    } finally {
      this.polling = false
    }
  }
  private reschedule(i: number) {
    const now = Date.now()
    for (const [j, m] of this.tiles.entries()) {
      if (this.paths[j] === this.paths[i] && chromeFor(m).following === chromeFor(this.tiles[i]).following)
        this.due[j] = now + m.display.refreshSeconds * 1000
    }
  }
  private visible(i: number) {
    const box = clipView(this.tiles[i].box, this.layout.left, this.win.getContentSize())
    return !!box && this.exposed(box)
  }
  private quoting = false
  async prepareQuote() {
    const i = this.viewer
    if (i === undefined || this.quoting || this.closed || !this.ready || this.paused()) return false
    this.quoting = true
    try {
      await this.idle()
      if (this.viewer !== i || !this.quoting) return false
      return (await this.js('__mixed.select(' + i + ')')) === this.paths[i] && this.viewer === i
    } catch {
      return false
    }
  }
  private viewer?: number
  private preview?: number
  private cancelPreview() {
    if (this.preview === undefined) return
    this.preview = undefined
    this.services.previews.cancel(this.view.webContents)
  }
  download(event: Electron.IpcMainInvokeEvent, format: string, data: unknown) {
    if (
      !this.ready ||
      this.closed ||
      this.viewer === undefined ||
      !this.layout.prefs.mediaViewer ||
      !this.layout.prefs.download ||
      event.sender !== this.view.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      !isXPage(event.sender.getURL()) ||
      !this.clip
    )
      return 'error'
    return this.services.save(format, data)
  }
  private dragTarget?: Electron.WebContents
  private gapInput(value: unknown) {
    if (
      !Array.isArray(value) ||
      this.viewer !== undefined ||
      !this.clip ||
      !this.ready ||
      this.closed ||
      this.win.isDestroyed()
    )
      return
    const [event, cx, cy, dx, dy] = value
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return
    const zoom = this.view.webContents.getZoomFactor()
    const origin = this.view.getBounds()
    const point = {
      x: Math.round(this.clip.x + origin.x + cx * zoom),
      y: Math.round(this.clip.y + origin.y + cy * zoom),
    }
    const over = (box: Box) =>
      point.x >= box.x && point.y >= box.y && point.x < box.x + box.width && point.y < box.y + box.height
    const hit = (page: SharedPage) => page.tiles.some((t) => over(t.box.clip ?? t.box))
    if (!this.dragTarget && (!over(this.clip) || hit(this))) return
    const target = [...this.registry.values()].find(
      (p) => p.win === this.win && p !== this && p.ready && p.clip && over(p.clip) && hit(p),
    )
    const wc = this.dragTarget ?? target?.view.webContents ?? this.win.webContents
    if (wc.isDestroyed()) {
      this.dragTarget = undefined
      return
    }
    const page = this.registry.get(wc.id)
    const view = page?.view.getBounds()
    const x = point.x - (page?.clip?.x ?? 0) - (view?.x ?? 0),
      y = point.y - (page?.clip?.y ?? 0) - (view?.y ?? 0)
    if (event === 'wheel') {
      if (Number.isFinite(dx) && Number.isFinite(dy))
        wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: -dx, deltaY: -dy, canScroll: true })
      return
    }
    if (event === 'pointerdown') {
      this.dragTarget = wc
      wc.focus()
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
    } else if (event === 'pointermove') {
      wc.sendInputEvent({ type: 'mouseMove', x, y, modifiers: this.dragTarget ? ['leftbuttondown'] : [] })
    } else if (this.dragTarget && (event === 'pointerup' || event === 'pointercancel')) {
      this.dragTarget = undefined
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    }
  }
  input(i: number, type: string, value: unknown = '') {
    if (type === 'gap') return this.gapInput(value)
    if (type === 'regions' && Array.isArray(value)) {
      this.authors = value
      this.watchRegions()
      return
    }
    const m = this.tiles[i]
    if (!this.ready || this.closed || !m || !Number.isInteger(i) || this.win.isDestroyed()) return
    const signal = parseGuestSignal(type, value)
    const wc = this.view.webContents
    if (signal?.type === 'heads') {
      this.heads[i] = signal.value
      return
    }
    if (signal?.type === 'expand') {
      if (signal.value && this.layout.prefs.mediaViewer && this.visible(i)) {
        this.cancelPreview()
        this.viewer = i
        this.win.contentView.addChildView(this.host)
      } else if (this.viewer === i) {
        this.viewer = undefined
        this.quoting = false
        this.win.contentView.removeChildView(this.host)
        this.win.contentView.addChildView(this.host, 0)
      }
      return
    }
    if (signal?.type === 'profile-preview') this.cancelPreview()
    if (this.viewer !== undefined || (this.paused() && !['key', 'wheel', 'focus'].includes(type))) return
    if (signal?.type === 'post-menu') {
      if (this.visible(i)) this.services.menu(signal.value, m, this.view)
      return
    }
    if (
      signal?.type === 'profile-preview' ||
      signal?.type === 'profile-follow' ||
      signal?.type === 'profile-unfollow'
    ) {
      const handle = signal.value
      if (!handle || !this.visible(i)) return
      if (signal.type === 'profile-preview') {
        this.preview = i
        this.services.previews.show(wc, m.profile, handle)
      } else if (this.preview === i)
        this.services.previews.act(wc, handle, signal.type === 'profile-follow' ? 'follow' : 'unfollow')
      return
    }
    if (signal?.type === 'resize-column' && m.resizeLeft) {
      this.win.webContents.send('signal', { key: m.key, profile: m.profile, type, value: signal.value })
      return
    }
    if (!['key', 'wheel', 'focus', 'prior'].includes(type) || typeof value !== 'string') return
    if (type === 'prior' && (!this.layout.prefs.prior || !parseGuestSignal(type, value))) return
    if (type === 'key' && (value === 'search' || value === 'toolbar')) this.win.webContents.focus()
    this.win.webContents.send('signal', { key: m.key, profile: m.profile, type, value })
  }
  command(key: string, action: string) {
    const i = this.tiles.findIndex((m) => m.key === key)
    if (i < 0) return false
    if (!this.ready) return true
    if (action === 'escape') this.view.webContents.send('shared-command', i, action)
    if (this.viewer !== undefined) return true
    if (action === 'focus') this.view.webContents.focus()
    if (
      [
        'focus',
        'newerHead',
        'olderHead',
        'top',
        'bottom',
        'next',
        'previous',
        'like',
        'repost',
        'bookmark',
      ].includes(action)
    )
      this.view.webContents.send('shared-command', i, action)
    if (action === 'reload' || action === 'base') {
      void this.js('cols()[' + i + '].scrollTop=0;__mixed.refresh(' + i + ')').catch(() => this.failure())
    }
    return true
  }
  begin(id: number) {
    this.pending.add(id)
  }
  async prepare(d: Request) {
    if (this.closed || (this.ready && this.paused())) return false
    try {
      const u = new URL(d.url),
        op = u.pathname.split('/').pop()
      const vars = () => {
        const v =
          JSON.parse(u.searchParams.get('variables') || 'null') ??
          JSON.parse(d.uploadData?.[0]?.bytes?.toString() || '{}').variables
        return typeof v === 'string' ? JSON.parse(v) : v
      }
      if (op === 'TweetDetail') {
        const id = vars()?.focalTweetId
        return !!(
          this.quoting &&
          id &&
          new URL(this.view.webContents.getURL()).pathname.split('/status/')[1] === id
        )
      }
      if (this.quoting) return false
      let i = -1
      if (op === 'HomeTimeline' || op === 'HomeLatestTimeline') {
        i = this.paths.findIndex(
          (p, j) => p === '/home' && chromeFor(this.tiles[j]).following === (op === 'HomeLatestTimeline'),
        )
        if (i < 0) {
          if (this.mounted) return false
          i = this.paths.indexOf('/home')
        }
      } else if (op === 'Bookmarks') i = this.paths.indexOf('/i/history')
      else if (op === 'ListLatestTweetsTimeline') i = this.paths.indexOf('/i/lists/' + vars().listId)
      else if (op === 'NotificationsTimeline') {
        const type = vars().timeline_type === 'Mentions' ? 'mentions' : 'all'
        i = this.paths.indexOf(type === 'mentions' ? '/notifications/mentions' : '/notifications')
        if (i >= 0 && !this.deferred.has(i)) {
          await this.js('__mixed.defer(' + JSON.stringify(type) + ')')
          this.deferred.add(i)
        }
      } else if (op === 'SearchTimeline') {
        const v = vars()
        const match = await this.js('__mixed.resolve(' + JSON.stringify([v.rawQuery, v.product]) + ')')
        if (match && this.paths[match[0]]?.startsWith('/search?')) {
          i = match[0]
          this.paths[i] = match[1]
        }
      } else return true
      if (i < 0) throw Error('Unknown timeline')
      if (this.viewer === i) return false
      const selected = await timeout(
        this.js(this.mounted ? '__mixed.select(' + i + ')' : 'location.pathname+location.search'),
        4000,
      )
      if (selected !== this.paths[i] || this.closed) throw Error('Unexpected timeline route')
      this.admitted.set(d.id, i)
      return true
    } catch {
      this.failure()
      return false
    }
  }
  async read(url: string) {
    if (!this.ready || this.paused()) return false
    const path = url.includes('/mentions/') ? '/notifications/mentions' : '/notifications'
    const visible = this.paths.flatMap((p, i) => (p === path && this.visible(i) ? [i] : []))
    return visible.length > 0 && (await this.js('__mixed.authorizeRead(' + JSON.stringify(visible) + ')'))
  }
  complete(d: { id: number; url: string; statusCode?: number }) {
    const i = this.admitted.get(d.id)
    this.admitted.delete(d.id)
    this.pending.delete(d.id)
    if (!this.mounted || this.closed) return
    if (i !== undefined && d.statusCode === 200 && this.tiles[i]) {
      this.reschedule(i)
      void this.js('__mixed.received(' + i + ')').catch(() => {})
    }
    if (d.url.endsWith('/last_seen_cursor.json')) {
      const index = this.paths.indexOf(d.url.includes('/mentions/') ? '/notifications/mentions' : '/notifications')
      void this.js('__mixed.ack(' + index + ',' + (d.statusCode === 200) + ')').catch(() => {})
    }
  }
}
