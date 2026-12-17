import { contextBridge, ipcRenderer } from 'electron'

type Details = {
  tabId?: number
  text?: string | null
  color?: string | number[]
  path?: string | Record<string, string>
  imageData?: ImageData | Record<string, ImageData>
  displayActionCountAsBadgeText?: boolean
}
type Methods = Record<string, (details: Details, ...args: unknown[]) => unknown>
type API = { action?: Methods; browserAction?: Methods; declarativeNetRequest?: Methods }

if (typeof location === 'undefined' || location.protocol === 'chrome-extension:') {
  contextBridge.exposeInMainWorld('sendToolbarUpdate', (tab: number | undefined, field: string, value: unknown) =>
    ipcRenderer.send('toolbar-update', tab, field, value),
  )
  contextBridge.executeInMainWorld({
    func: () => {
      const world = globalThis as typeof globalThis & {
        chrome?: API
        browser?: API
        sendToolbarUpdate(tab: number | undefined, field: string, value: unknown): void
      }
      const seen = new Set<Methods>()
      function observe(target: Methods | undefined, names: string[]) {
        if (!target || seen.has(target)) return
        seen.add(target)
        for (const name of names) {
          const original = target[name]
          if (!original) continue
          target[name] = function (details, ...args) {
            const result = original.call(target, details, ...args)
            try {
              const { tabId, imageData, path, color } = details
              const send = (field: string, value: unknown) => world.sendToolbarUpdate(tabId, field, value)
              if (name === 'setExtensionActionOptions') {
                if (typeof details.displayActionCountAsBadgeText === 'boolean')
                  send('count', details.displayActionCountAsBadgeText)
              } else if (name === 'setBadgeText') send('text', details.text)
              else if (name === 'setIcon') {
                if (path) send('path', path)
                else if (imageData) {
                  const image =
                    imageData instanceof ImageData
                      ? imageData
                      : Object.values(imageData).sort((a, b) => Math.abs(a.width - 32) - Math.abs(b.width - 32))[0]
                  const canvas = new OffscreenCanvas(image.width, image.height)
                  canvas.getContext('2d')!.putImageData(image, 0, 0)
                  const small = new OffscreenCanvas(32, 32).getContext('2d')!
                  small.drawImage(canvas, 0, 0, 32, 32)
                  send('pixels', Array.from(small.getImageData(0, 0, 32, 32).data))
                }
              } else {
                const ctx = new OffscreenCanvas(1, 1).getContext('2d')!
                ctx.fillStyle =
                  typeof color === 'string'
                    ? color
                    : `rgba(${color![0]},${color![1]},${color![2]},${(color![3] ?? 255) / 255})`
                ctx.fillRect(0, 0, 1, 1)
                send(
                  name === 'setBadgeTextColor' ? 'color' : 'background',
                  Array.from(ctx.getImageData(0, 0, 1, 1).data),
                )
              }
            } catch {}
            return result
          }
        }
      }
      for (const api of [world.chrome, world.browser]) {
        for (const action of [api?.action, api?.browserAction])
          observe(action, ['setIcon', 'setBadgeText', 'setBadgeBackgroundColor', 'setBadgeTextColor'])
        observe(api?.declarativeNetRequest, ['setExtensionActionOptions'])
      }
    },
  })
}
