import { contextBridge, ipcRenderer } from 'electron'

// Electron rejects queries for the optional downloads permission. Keep it denied.
contextBridge.executeInMainWorld({
  func: () => {
    type Contains = (
      query: { permissions?: string[] },
      callback?: (allowed: boolean) => void,
    ) => Promise<boolean> | void
    const { permissions } = (globalThis as typeof globalThis & { chrome: { permissions: { contains: Contains } } })
      .chrome
    const contains = permissions.contains.bind(permissions)
    permissions.contains = (query, callback) => {
      if (!query.permissions?.includes('downloads')) return contains(query, callback)
      const denied = Promise.resolve(false)
      if (callback) return void denied.then(callback)
      return denied
    }
  },
})

window.addEventListener(
  'click',
  (event) => {
    if (!(event.target instanceof Element)) return
    const link = event.target.closest<HTMLAnchorElement>('#btn-download')
    if (!link) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.isTrusted || !link.href.startsWith('blob:' + location.origin + '/')) return
    const image = Array.from(document.images).find((img) => img.src === link.href)
    if (!image?.naturalWidth || image.naturalWidth * image.naturalHeight > 32_000_000) return
    const canvas = document.createElement('canvas')
    canvas.width = image.naturalWidth
    canvas.height = image.naturalHeight
    canvas.getContext('2d')!.drawImage(image, 0, 0)
    ipcRenderer.send('save-capture', canvas.toDataURL('image/png'))
  },
  true,
)
