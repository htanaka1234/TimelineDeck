import { BrowserWindow, dialog, type WebContents, type Session, type Extension } from 'electron'
import { savePng } from './downloads'
import path from 'node:path'

export function showCapture(owner: BrowserWindow, session: Session, id: string, url: string) {
  const preview = new BrowserWindow({
    parent: owner,
    width: 920,
    height: 720,
    webPreferences: {
      session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'capture-preload.cjs'),
    },
  })
  const wc = preview.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.on('will-redirect', (e) => e.preventDefault())
  const unload = (_: Electron.Event, ext: Extension) => {
    if (ext.id === id) preview.destroy()
  }
  session.extensions.on('extension-unloaded', unload)
  preview.once('closed', () => session.extensions.off('extension-unloaded', unload))
  let saving = false
  wc.ipc.on('save-capture', async (event, data) => {
    if (typeof data !== 'string' || !data.startsWith('data:image/png;base64,') || data.length > 180_000_000) return
    if (saving || event.senderFrame !== wc.mainFrame || wc.getURL() !== url) return
    saving = true
    try {
      await savePng(
        preview,
        data,
        () => {
          if (preview.isDestroyed() || wc.getURL() !== url) throw Error('Capture closed')
        },
        'screenshot',
      )
    } catch (e) {
      if (!preview.isDestroyed()) dialog.showErrorBox('GoFullPage', String(e))
    } finally {
      saving = false
    }
  })
  void preview.loadURL(url).catch(() => {
    if (!preview.isDestroyed()) preview.destroy()
  })
}

export async function fullScreenshot(tab: WebContents) {
  const debug = tab.debugger
  const attach = !debug.isAttached()
  if (attach) debug.attach()
  try {
    const {
      cssContentSize: { width, height },
    } = await debug.sendCommand('Page.getLayoutMetrics')
    if (!(width > 0 && height > 0 && width <= 16384 && height <= 32768 && width * height <= 32_000_000))
      throw Error('Page too large')
    const { data } = await debug.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    })
    return 'data:image/png;base64,' + data
  } finally {
    if (attach && !tab.isDestroyed() && debug.isAttached()) debug.detach()
  }
}

export async function imageList(
  tab: WebContents,
): Promise<{ allImages: string[]; linkedImages: string[]; origin: string }> {
  return tab.executeJavaScriptInIsolatedWorld(231, [
    {
      code: `(() => {
    const allImages = new Set()
    const linkedImages = new Set()
    for (const img of document.images) {
      if (allImages.size >= 2000) break
      const value = img.currentSrc || img.src
      if (!value || value.length > 8192) continue
      try {
        const url = new URL(value)
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) continue
        allImages.add(url.href)
      } catch {}
    }
    for (const link of document.links) {
      if (allImages.has(link.href)) linkedImages.add(link.href)
    }
    return {allImages:[...allImages],linkedImages:[...linkedImages],origin:location.origin}
  })()`,
    },
  ])
}

export async function saveImages(win: BrowserWindow, tab: WebContents, urls: string[], check: () => void) {
  for (const url of urls) {
    check()
    // Read pixels in the page's origin. A tainted canvas cannot be exported.
    const data = await tab.executeJavaScriptInIsolatedWorld(231, [
      {
        code: `(() => {
      const url = ${JSON.stringify(url)}
      const img = Array.from(document.images).find(i => (i.currentSrc || i.src) === url)
      if (!img || !img.complete || !img.naturalWidth || img.naturalWidth * img.naturalHeight > 32000000)
        throw Error('Image unavailable')
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      canvas.getContext('2d').drawImage(img,0,0)
      return canvas.toDataURL('image/png')
    })()`,
      },
    ])
    check()
    if (!data.startsWith('data:image/png;base64,')) throw Error('Invalid image')
    if (!(await savePng(win, data, check, 'image'))) break
  }
}
