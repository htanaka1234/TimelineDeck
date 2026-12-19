import { contextBridge, ipcRenderer } from 'electron'
import { createDeckClient, type TilePoint } from '@timelinedeck/core/deck'
import { subscribe } from './subscribe'

const api = createDeckClient({
  boot: () => ipcRenderer.invoke('boot'),
  seed: (state) => ipcRenderer.invoke('seed', state),
  change: (deck, change) => ipcRenderer.invoke('change', deck, change),
  dragTile: (deck, point) => ipcRenderer.send('drag-tile', deck, point),
  onTileDrag: (listener) =>
    subscribe('tile-drag', (point: TilePoint | null, request?: string) => {
      const drop = listener(point, !!request)
      if (request) ipcRenderer.send('tile-slot-' + request, drop)
    }),
  dropTile: (deck, tile, point) => ipcRenderer.invoke('drop-tile', deck, tile, point),
  navigate: (id, separate = false) => ipcRenderer.invoke('navigate', id, separate),
  panel: (panel) => ipcRenderer.invoke('panel', panel),
  demo: (post, action) => ipcRenderer.invoke('demo', post, action),
  onSnapshot: (listener) => subscribe('snapshot', listener),
  onPanel: (listener) => subscribe('panel', listener),
  onPosts: (listener) => subscribe('posts', listener),
  pickSettings: () => ipcRenderer.invoke('pick-settings'),
  pickDirectory: () => ipcRenderer.invoke('pick-directory'),
  downloads: (action) => ipcRenderer.invoke('downloads', action),
  pickBrowser: () => ipcRenderer.invoke('pick-browser'),
  applyStorage: (paths, restore) => ipcRenderer.invoke('apply-storage', paths, restore),
  sync: (layout) => ipcRenderer.send('sync', layout),
  command: (key, action) => ipcRenderer.send('command', key, action),
  postMenu: (selection, body, author, tile) => ipcRenderer.send('post-menu', selection, body, author, tile),
  onSignal: (listener) => subscribe('signal', listener),
  link: (...args) => ipcRenderer.invoke('open', ...args),
  webAddress: (...args) => ipcRenderer.invoke('web-address', ...args),
  extensionPopup: (tile, key, anchor) => ipcRenderer.invoke('extension-popup', tile, key, anchor),
  tools: (...args) => ipcRenderer.invoke('tools', ...args),
  extensions: (cmd) => ipcRenderer.invoke('extensions', cmd),
})
contextBridge.exposeInMainWorld('deck', api)
