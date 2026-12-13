import { contextBridge, ipcRenderer } from 'electron'
import type { Panel } from './panels'
import type { Change } from './workspace'
import type { Post, Action } from './sample-posts'
import type {
  Snapshot,
  AddonCommand,
  Addon,
  Boot,
  Layout,
  Signal,
  State,
  RestorePreview,
  StoragePaths,
} from './model'

function subscribe<T extends unknown[]>(channel: string, listener: (...args: T) => void) {
  const handler = (_: unknown, ...args: T) => listener(...args)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}
// A peer can commit a change while React is mounting. Listen before boot
// and retain just the latest value until the local root subscribes.
function latest<T>(channel: string, accept: (data: T) => boolean = () => true) {
  let pending: T | undefined
  let receive: ((data: T) => void) | undefined
  const deliver = (data: T) => {
    if (!accept(data)) return
    if (receive) receive(data)
    else pending = data
  }
  subscribe(channel, deliver)
  const listen = (listener: (data: T) => void) => {
    receive = listener
    if (pending !== undefined) listener(pending)
    pending = undefined
    return () => {
      receive = undefined
    }
  }
  return { deliver, listen }
}
// Keep only snapshots newer than any this window has seen, including boot.
let revision = 0
function newer(next: Snapshot) {
  if (next.revision <= revision) return false
  revision = next.revision
  return true
}
const snapshots = latest<Snapshot>('snapshot', newer)
const panels = latest<Panel>('panel')
const posts = latest<Post[]>('posts')
const api = {
  boot: async (): Promise<Boot> => {
    const boot: Boot = await ipcRenderer.invoke('boot')
    newer(boot)
    return boot
  },
  seed: (state: State): Promise<boolean> => ipcRenderer.invoke('seed', state),
  // Apply the committed snapshot before resolving, so a caller that drops its
  // optimistic edit never renders the state from before this change.
  change: async (deck: string, change: Change): Promise<boolean> => {
    const result: Snapshot | boolean = await ipcRenderer.invoke('change', deck, change)
    if (typeof result === 'object') snapshots.deliver(result)
    return !!result
  },
  navigate: (id: string, separate = false): Promise<void> => ipcRenderer.invoke('navigate', id, separate),
  panel: (panel: Panel): Promise<void> => ipcRenderer.invoke('panel', panel),
  demo: (post: Post, action?: Action): Promise<void> => ipcRenderer.invoke('demo', post, action),
  onSnapshot: snapshots.listen,
  onPanel: panels.listen,
  onPosts: posts.listen,
  pickSettings: (): Promise<RestorePreview | 'invalid' | null> => ipcRenderer.invoke('pick-settings'),
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('pick-directory'),
  pickBrowser: (): Promise<string | null> => ipcRenderer.invoke('pick-browser'),
  applyStorage: (paths: StoragePaths, restore?: string): Promise<boolean> =>
    ipcRenderer.invoke('apply-storage', paths, restore),
  sync: (layout: Layout) => ipcRenderer.send('sync', layout),
  dragCaption: (x: number, y: number, fraction: number, offset: number) =>
    ipcRenderer.send('caption-drag', x, y, fraction, offset),
  command: (key: string, action: string) => ipcRenderer.send('command', key, action),
  postMenu: (selection: string, body: string, author: string) =>
    ipcRenderer.send('post-menu', selection, body, author),
  onSignal: (listener: (signal: Signal) => void) => subscribe('signal', listener),
  link: (url: string, profile?: string) => ipcRenderer.invoke('open', url, profile) as Promise<boolean>,
  tools: (action: string) => ipcRenderer.invoke('tools', action) as Promise<string>,
  extensions: (cmd: AddonCommand): Promise<Addon[]> => ipcRenderer.invoke('extensions', cmd),
}
contextBridge.exposeInMainWorld('deck', api)
declare global {
  interface Window {
    deck: typeof api
  }
}
