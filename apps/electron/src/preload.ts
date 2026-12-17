import { contextBridge, ipcRenderer } from 'electron'
import { createDeckClient } from '@timelinedeck/core/deck'
import { subscribe } from './subscribe'

const api = createDeckClient({
  boot: () => ipcRenderer.invoke('boot'),
  seed: (state) => ipcRenderer.invoke('seed', state),
  change: (deck, change) => ipcRenderer.invoke('change', deck, change),
  navigate: (id, separate = false) => ipcRenderer.invoke('navigate', id, separate),
  panel: (panel) => ipcRenderer.invoke('panel', panel),
  demo: (post, action) => ipcRenderer.invoke('demo', post, action),
  onSnapshot: (listener) => subscribe('snapshot', listener),
  onPanel: (listener) => subscribe('panel', listener),
  onPosts: (listener) => subscribe('posts', listener),
  pickSettings: () => ipcRenderer.invoke('pick-settings'),
  pickDirectory: () => ipcRenderer.invoke('pick-directory'),
  pickBrowser: () => ipcRenderer.invoke('pick-browser'),
  applyStorage: (paths, restore) => ipcRenderer.invoke('apply-storage', paths, restore),
  sync: (layout) => ipcRenderer.send('sync', layout),
  command: (key, action) => ipcRenderer.send('command', key, action),
  postMenu: (selection, body, author, tile) => ipcRenderer.send('post-menu', selection, body, author, tile),
  onSignal: (listener) => subscribe('signal', listener),
  link: (url, profile) => ipcRenderer.invoke('open', url, profile),
  webAddress: (tile, url) => ipcRenderer.invoke('web-address', tile, url),
  extensionPopup: (tile, key, anchor) => ipcRenderer.invoke('extension-popup', tile, key, anchor),
  tools: (action) => ipcRenderer.invoke('tools', action),
  extensions: (cmd) => ipcRenderer.invoke('extensions', cmd),
})
contextBridge.exposeInMainWorld('deck', api)
