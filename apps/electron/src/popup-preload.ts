import { contextBridge, ipcRenderer } from 'electron'

import { installActiveTab, type ActiveTab } from '@timelinedeck/core/active-tab'

type CaptureOptions = { format?: string; quality?: number }
type Tabs = {
  create(options: { url: string }): Promise<unknown>
  getCurrent?: (callback?: (tab: undefined) => void) => Promise<undefined> | void
  captureVisibleTab?: (id?: number | CaptureOptions, options?: CaptureOptions) => Promise<string>
}
type API = {
  scripting?: {
    executeScript(details: {
      target: { tabId: number; allFrames?: boolean }
      func?: { name: string }
    }): Promise<unknown>
  }
  tabs: Tabs
  runtime: {
    openOptionsPage: () => Promise<void>
    sendMessage(message: { type?: string; imagesToDownload?: string[] }, ...args: unknown[]): unknown
  }
}

const { fullPage, downloader, ...current }: ActiveTab & { fullPage?: boolean; downloader?: boolean } =
  ipcRenderer.sendSync('popup-tab')
if (fullPage)
  contextBridge.exposeInMainWorld('showCapture', (url: string) => ipcRenderer.invoke('popup-result', url))
if (downloader) {
  contextBridge.exposeInMainWorld('tileImages', () => ipcRenderer.invoke('popup-images'))
  let clicked = false
  window.addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || !(e.target instanceof Element)) return
      const button = e.target.closest('button')
      if (!button || (button.title !== 'Download' && button.textContent?.trim() !== 'Download')) return
      clicked = true
      setTimeout(() => {
        clicked = false
      }, 0)
    },
    true,
  )
  contextBridge.exposeInMainWorld('saveTileImages', async (urls: string[]) => {
    if (!clicked) return
    clicked = false
    try {
      await ipcRenderer.invoke('save-images', urls)
    } catch {
      window.alert('Image Downloader: Unable to save this image. Check page access and the selected PNG file.')
    }
  })
}
contextBridge.executeInMainWorld({ func: installActiveTab, args: [current] })
if (current.url)
  contextBridge.exposeInMainWorld('captureTile', (id: number, format?: string, quality?: number) =>
    ipcRenderer.invoke('popup-capture', id, format, quality),
  )
contextBridge.executeInMainWorld({
  args: [current],
  func: (current: ActiveTab) => {
    const scope = globalThis as typeof globalThis & {
      chrome: API
      browser?: API
      showCapture?: (url: string) => Promise<void>
      tileImages?: () => Promise<unknown>
      saveTileImages: (urls: string[]) => Promise<void>
      captureTile: (id: number, format?: string, quality?: number) => Promise<string>
    }
    if (scope.showCapture) {
      // GoFullPage uses IndexedDB when the legacy FileSystem API is unavailable.
      Object.defineProperty(window, 'webkitRequestFileSystem', { value: undefined })
      scope.chrome.tabs.create = ({ url }) => scope.showCapture!(url)
    }
    if (scope.tileImages && scope.chrome.scripting) {
      const runtime = scope.chrome.runtime
      const send = runtime.sendMessage.bind(runtime)
      runtime.sendMessage = (message, ...args) => {
        if (message?.type !== 'downloadImages' || !message.imagesToDownload) return send(message, ...args)
        const done = scope.saveTileImages(message.imagesToDownload)
        const callback = args[0]
        if (typeof callback === 'function') return void done.then(() => callback())
        return done
      }
      const scripting = scope.chrome.scripting
      const execute = scripting.executeScript.bind(scripting)
      scripting.executeScript = async (details) => {
        if (
          details.target.tabId !== current.id ||
          !details.target.allFrames ||
          details.func?.name !== 'findImages'
        )
          return execute(details)
        return [{ frameId: 0, result: await scope.tileImages!() }]
      }
    }
    for (const api of new Set([scope.chrome, scope.browser])) {
      if (!api) continue
      api.tabs.getCurrent ??= (callback) => {
        const result = Promise.resolve(undefined)
        if (callback) return void result.then(callback)
        return result
      }
      if (current.url)
        api.tabs.captureVisibleTab ??= (id = current.windowId, options) => {
          const settings = typeof id === 'number' ? options : id
          return scope.captureTile(
            typeof id === 'number' ? id : current.windowId,
            settings?.format,
            settings?.quality,
          )
        }
      api.runtime.openOptionsPage = async () => {
        window.dispatchEvent(new Event('deck-options'))
      }
    }
  },
})
window.addEventListener('deck-options', () => ipcRenderer.send('popup-options'))
window.addEventListener('DOMContentLoaded', () => {
  const resize = () => {
    const body = document.body
    ipcRenderer.send(
      'popup-size',
      Math.max(document.documentElement.scrollWidth, body.scrollWidth),
      Math.max(body.scrollHeight, body.getBoundingClientRect().bottom),
    )
  }
  new ResizeObserver(resize).observe(document.body)
  resize()
})
