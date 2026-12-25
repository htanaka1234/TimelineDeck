import { contextBridge, ipcRenderer } from 'electron'
import { createDeckClient, type TilePoint } from '@timelinedeck/core/deck'
import type { Signal } from '@timelinedeck/core/model'
import { subscribe } from './subscribe'

const api = createDeckClient({
  boot: () => ipcRenderer.invoke('boot'),
  change: (deck, change) => ipcRenderer.invoke('change', deck, change),
  navigate: (id) => ipcRenderer.invoke('navigate', id, false),
  panel: (panel) => ipcRenderer.invoke('panel', panel),
  onSnapshot: (listener) => subscribe('snapshot', listener),
  onPanel: (listener) => subscribe('panel', listener),
  sync: (layout) => ipcRenderer.send('sync', layout),
  command: (key, action) => ipcRenderer.send('command', key, action),
  onSignal: (listener) =>
    subscribe('signal', (payload: Signal | Signal[]) => {
      if (Array.isArray(payload)) {
        for (const signal of payload) listener(signal)
      } else listener(payload)
    }),
  link: (...args) => ipcRenderer.invoke('open', ...args),
  capabilities: {
    test: process.argv.includes('--test-deck')
      ? {
          seed: (state) => ipcRenderer.invoke('seed', state),
        }
      : undefined,
    tileDrag: {
      dragTile: (deck, point) => ipcRenderer.send('drag-tile', deck, point),
      onTileDrag: (listener) =>
        subscribe('tile-drag', (point: TilePoint | null, request?: string) => {
          const drop = listener(point, !!request)
          if (request) ipcRenderer.send('tile-slot-' + request, drop)
        }),
      dropTile: (deck, tile, point) => ipcRenderer.invoke('drop-tile', deck, tile, point),
    },
    demo: {
      demo: (post, action) => ipcRenderer.invoke('demo', post, action),
      onPosts: (listener) => subscribe('posts', listener),
    },
    storage: {
      pickSettings: () => ipcRenderer.invoke('pick-settings'),
      pickDirectory: () => ipcRenderer.invoke('pick-directory'),
      applyStorage: (paths, restore) => ipcRenderer.invoke('apply-storage', paths, restore),
    },
    downloads: {
      downloads: (action) => ipcRenderer.invoke('downloads', action),
    },
    browser: {
      pickBrowser: () => ipcRenderer.invoke('pick-browser'),
    },
    postMenu: {
      postMenu: (selection, body, author, tile) => ipcRenderer.send('post-menu', selection, body, author, tile),
    },
    menu: {
      menu: (items) => ipcRenderer.invoke('menu', items),
    },
    web: {
      webAddress: (...args) => ipcRenderer.invoke('web-address', ...args),
    },
    extensions: {
      extensionPopup: (tile, key, anchor) => ipcRenderer.invoke('extension-popup', tile, key, anchor),
      extensions: (cmd) => ipcRenderer.invoke('extensions', cmd),
    },
    desktop: {
      openDeck: (id) => ipcRenderer.invoke('navigate', id, true),
      tools: (...args) => ipcRenderer.invoke('tools', ...args),
    },
  },
})
contextBridge.exposeInMainWorld('deck', api)
