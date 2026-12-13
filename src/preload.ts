import { contextBridge, ipcRenderer } from 'electron'
import type { AddonCommand, Addon, Boot, Layout, Signal, State, RestorePreview, StoragePaths } from './model'

const api = {
  boot: (): Promise<Boot> => ipcRenderer.invoke('boot'),
  save: (state: State): Promise<boolean> => ipcRenderer.invoke('save', state),
  pickSettings: (): Promise<RestorePreview | 'invalid' | null> => ipcRenderer.invoke('pick-settings'),
  pickDirectory: (): Promise<string | null> => ipcRenderer.invoke('pick-directory'),
  applyStorage: (paths: StoragePaths, restore?: string): Promise<boolean> =>
    ipcRenderer.invoke('apply-storage', paths, restore),
  sync: (layout: Layout) => ipcRenderer.send('sync', layout),
  dragCaption: (x: number, y: number, fraction: number, offset: number) =>
    ipcRenderer.send('caption-drag', x, y, fraction, offset),
  command: (key: string, action: string) => ipcRenderer.send('command', key, action),
  postMenu: (selection: string, body: string, author: string) =>
    ipcRenderer.send('post-menu', selection, body, author),
  onSignal: (listener: (ev: Signal) => void) => {
    const handler = (_: unknown, ev: Signal) => listener(ev)
    ipcRenderer.on('signal', handler)
    return () => {
      ipcRenderer.removeListener('signal', handler)
    }
  },
  link: (url: string) => ipcRenderer.invoke('open', url) as Promise<boolean>,
  tools: (action: string) => ipcRenderer.invoke('tools', action) as Promise<string>,
  extensions: (cmd: AddonCommand): Promise<Addon[]> => ipcRenderer.invoke('extensions', cmd),
}
contextBridge.exposeInMainWorld('deck', api)
declare global {
  interface Window {
    deck: typeof api
  }
}
