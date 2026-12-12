import { contextBridge, ipcRenderer } from 'electron'
import type { AddonCommand, Addon, Boot, Layout, Signal, State } from './model'

const api = {
  boot: (): Promise<Boot> => ipcRenderer.invoke('boot'),
  save: (state: State): Promise<boolean> => ipcRenderer.invoke('save', state),
  sync: (layout: Layout) => ipcRenderer.send('sync', layout),
  command: (key: string, action: string) => ipcRenderer.send('command', key, action),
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
