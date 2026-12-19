import type { Panel } from './panels'
import type { Change } from './workspace'
import type { Drop } from './tiles'
import type { Post, Action } from './sample-posts'
import type {
  Snapshot,
  AddonCommand,
  Addon,
  Box,
  Boot,
  Layout,
  Signal,
  State,
  RestorePreview,
  StoragePaths,
} from './model'

type Subscribe<T> = (listener: (data: T) => void) => () => void
export type TilePoint = { x: number; y: number }
export type DownloadSettings = { folder: string; system: boolean; ask: boolean }
export type DownloadAction = 'get' | 'choose' | 'reset' | 'ask' | 'direct'

export interface DeckHost {
  boot(): Promise<Boot>
  seed(state: State): Promise<boolean>
  change(deck: string, change: Change): Promise<Snapshot | boolean>
  dragTile(deck: string, point: (TilePoint & { tile: string }) | null): void
  onTileDrag(listener: (point: TilePoint | null, finish: boolean) => Drop | null): () => void
  dropTile(deck: string, tile: string, point: TilePoint & { title: string }): Promise<boolean>
  navigate(id: string, separate?: boolean): Promise<void>
  panel(panel: Panel): Promise<void>
  demo(post: Post, action?: Action): Promise<void>
  onSnapshot: Subscribe<Snapshot>
  onPanel: Subscribe<Panel>
  onPosts: Subscribe<Post[]>
  pickSettings(): Promise<RestorePreview | 'invalid' | null>
  pickDirectory(): Promise<string | null>
  downloads(action: DownloadAction): Promise<DownloadSettings>
  pickBrowser(): Promise<string | null>
  applyStorage(paths: StoragePaths, restore?: string): Promise<boolean>
  sync(layout: Layout): void
  command(key: string, action: string): void
  postMenu(selection: string, body: string, author: string, tile?: string): void
  onSignal: Subscribe<Signal>
  link(url: string, profile?: string, shift?: boolean, tile?: string): Promise<boolean>
  webAddress(tile: string, url: string, shift?: boolean): Promise<boolean>
  extensionPopup(tile: string, key: string, anchor: Box): Promise<void>
  tools(action: string, shift?: boolean): Promise<string | void>
  extensions(cmd: AddonCommand): Promise<Addon[]>
}

// A peer can commit a change while React is mounting. Listen before boot
// and retain just the latest value until the local root subscribes.
function latest<T>(subscribe: Subscribe<T>, accept: (data: T) => boolean = () => true) {
  let pending: T | undefined
  let receive: ((data: T) => void) | undefined
  const deliver = (data: T) => {
    if (!accept(data)) return
    if (receive) receive(data)
    else pending = data
  }
  subscribe(deliver)
  const listen = (listener: (data: T) => void) => {
    receive = listener
    if (pending !== undefined) listener(pending)
    pending = undefined
    return () => {
      receive = undefined
    }
  }
  return {
    deliver,
    listen,
    discardPending() {
      pending = undefined
    },
  }
}

export interface DeckClient extends Omit<DeckHost, 'change'> {
  change(deck: string, change: Change): Promise<boolean>
}

export function createDeckClient(host: DeckHost): DeckClient {
  // Keep only snapshots newer than any this window has seen, including boot.
  let revision = 0
  function newer(next: Snapshot) {
    if (next.revision <= revision) return false
    revision = next.revision
    return true
  }
  const snapshots = latest<Snapshot>((receive) => host.onSnapshot(receive), newer)
  const panels = latest<Panel>((receive) => host.onPanel(receive))
  const posts = latest<Post[]>((receive) => host.onPosts(receive))

  return {
    seed: (state) => host.seed(state),
    dragTile: (deck, point) => host.dragTile(deck, point),
    onTileDrag: (listener) => host.onTileDrag(listener),
    dropTile: (deck, tile, point) => host.dropTile(deck, tile, point),
    navigate: (id, separate) => host.navigate(id, separate),
    panel: (panel) => host.panel(panel),
    demo: (post, action) => host.demo(post, action),
    pickSettings: () => host.pickSettings(),
    pickDirectory: () => host.pickDirectory(),
    downloads: (action) => host.downloads(action),
    pickBrowser: () => host.pickBrowser(),
    applyStorage: (paths, restore) => host.applyStorage(paths, restore),
    sync: (layout) => host.sync(layout),
    command: (key, action) => host.command(key, action),
    postMenu: (selection, body, author, tile) => host.postMenu(selection, body, author, tile),
    onSignal: (listener) => host.onSignal(listener),
    link: (...args) => host.link(...args),
    webAddress: (...args) => host.webAddress(...args),
    extensionPopup: (tile, key, anchor) => host.extensionPopup(tile, key, anchor),
    tools: (...args) => host.tools(...args),
    extensions: (cmd) => host.extensions(cmd),
    onSnapshot: snapshots.listen,
    onPanel: panels.listen,
    onPosts: posts.listen,
    async boot() {
      const boot = await host.boot()
      if (newer(boot)) snapshots.discardPending()
      return boot
    },
    async change(deck: string, change: Change) {
      const result = await host.change(deck, change)
      if (typeof result === 'object') snapshots.deliver(result)
      return !!result
    },
  }
}
