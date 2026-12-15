import { ipcRenderer } from 'electron'

export function subscribe<T extends unknown[]>(channel: string, listener: (...args: T) => void) {
  const handler = (_: unknown, ...args: T) => listener(...args)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}
