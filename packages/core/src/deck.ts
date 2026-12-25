import type { Panel } from './panels'
import type { Change } from './workspace'
import type { MenuItem } from './menus'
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
export type TilePoint = { x: number; y: number; clientX?: number; clientY?: number }
export type DownloadSettings = { folder: string; system: boolean; ask: boolean }
export type DownloadAction = 'get' | 'choose' | 'reset' | 'ask' | 'direct'

export interface DeckHost {
  boot(): Promise<Boot>
  change(deck: string, change: Change): Promise<Snapshot | boolean>
  navigate(id: string): Promise<void>
  panel(panel: Panel): Promise<void>
  onSnapshot: Subscribe<Snapshot>
  onPanel: Subscribe<Panel>
  sync(layout: Layout): void
  command(key: string, action: string): void
  onSignal: Subscribe<Signal>
  link(url: string, profile?: string, shift?: boolean, tile?: string): Promise<boolean>
  capabilities: DeckCapabilities
}

export interface DeckCapabilities {
  help?: (action: string) => Promise<string | void>
  openDeck?: (id: string) => Promise<void>
  closePanel?: () => void
  detachSearch?: (profile: string, url: string) => void
  test?: {
    seed(state: State): Promise<boolean>
  }
  tileDrag?: {
    dragTile(deck: string, point: (TilePoint & { tile: string }) | null): void
    onTileDrag(listener: (point: TilePoint | null, finish: boolean) => Drop | null): () => void
    dropTile(deck: string, tile: string, point: TilePoint & { title: string }): Promise<boolean>
  }
  demo?: {
    demo(post: Post, action?: Action): Promise<void>
    onPosts: Subscribe<Post[]>
  }
  storage?: {
    exportSettings?(): Promise<boolean>
    pickSettings(source?: 'electron'): Promise<RestorePreview | 'invalid' | null>
    pickDirectory(): Promise<string | null>
    applyStorage(paths: StoragePaths, restore?: string): Promise<boolean>
  }
  downloads?: {
    downloads(action: DownloadAction): Promise<DownloadSettings>
  }
  browser?: {
    pickBrowser(): Promise<string | null>
  }
  postMenu?: {
    postMenu(selection: string, body: string, author: string, tile?: string): void
  }
  web?: {
    webAddress(tile: string, url: string, shift?: boolean): Promise<boolean>
  }
  // Shows a native menu at the pointer. Resolves to the chosen number.
  menu?: {
    menu(items: MenuItem<number>[]): Promise<number | null>
  }
  extensions?: {
    extensionPopup(tile: string, key: string, anchor: Box): Promise<void>
    extensions(cmd: AddonCommand): Promise<Addon[]>
  }
  caption?: (action: 'minimize' | 'maximize' | 'fullscreen' | 'close-window' | 'drag-window' | 'quit') => void
  watchCaptionExit?: (height: number) => void
  desktop?: {
    openDeck(id: string): Promise<void>
    tools(action: string, shift?: boolean): Promise<string | void>
  }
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
  const { test, tileDrag, demo, storage, downloads, browser, postMenu, menu, web, extensions, desktop } =
    host.capabilities
  const posts = demo && latest<Post[]>((receive) => demo.onPosts(receive))

  return {
    navigate: (id) => host.navigate(id),
    panel: (panel) => host.panel(panel),
    sync: (layout) => host.sync(layout),
    command: (key, action) => host.command(key, action),
    onSignal: (listener) => host.onSignal(listener),
    link: (...args) => host.link(...args),
    onSnapshot: snapshots.listen,
    onPanel: panels.listen,
    capabilities: {
      test: test && {
        seed: (state) => test.seed(state),
      },
      tileDrag: tileDrag && {
        dragTile: (deck, point) => tileDrag.dragTile(deck, point),
        onTileDrag: (listener) => tileDrag.onTileDrag(listener),
        dropTile: (deck, tile, point) => tileDrag.dropTile(deck, tile, point),
      },
      demo: demo &&
        posts && {
          demo: (post, action) => demo.demo(post, action),
          onPosts: posts.listen,
        },
      storage: storage && {
        exportSettings: storage.exportSettings,
        pickSettings: (source) => storage.pickSettings(source),
        pickDirectory: () => storage.pickDirectory(),
        applyStorage: (paths, restore) => storage.applyStorage(paths, restore),
      },
      downloads: downloads && {
        downloads: (action) => downloads.downloads(action),
      },
      browser: browser && {
        pickBrowser: () => browser.pickBrowser(),
      },
      postMenu: postMenu && {
        postMenu: (selection, body, author, tile) => postMenu.postMenu(selection, body, author, tile),
      },
      menu: menu && {
        menu: (items) => menu.menu(items),
      },
      web: web && {
        webAddress: (...args) => web.webAddress(...args),
      },
      extensions: extensions && {
        extensionPopup: (tile, key, anchor) => extensions.extensionPopup(tile, key, anchor),
        extensions: (cmd) => extensions.extensions(cmd),
      },
      desktop: desktop && {
        openDeck: (id) => desktop.openDeck(id),
        tools: (...args) => desktop.tools(...args),
      },
    },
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
