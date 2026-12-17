import { BrowserWindow, nativeImage, screen, type Extension, type Session, type WebContents } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { webUrl, type Box } from '@timelinedeck/core/model'

export function webAction(extension: Extension, override?: unknown) {
  const m = extension.manifest
  const action = m.action ?? m.browser_action ?? m.page_action
  const icons = override ?? action?.default_icon ?? m.icons
  const popup = !!action?.default_popup
  if (!icons) return { popup }
  let icon = icons
  if (typeof icons !== 'string') {
    const sizes = Object.keys(icons)
      .map(Number)
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    if (!sizes.length) return { popup }
    icon = icons[sizes.find((n) => n >= 32) ?? sizes[sizes.length - 1]]
  }
  if (typeof icon !== 'string') return { popup }
  try {
    const root = fs.realpathSync(extension.path)
    const file = fs.realpathSync(path.join(root, icon))
    if (!file.startsWith(root + path.sep)) return { popup }
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) return { popup }
    const image = nativeImage.createFromBuffer(fs.readFileSync(file))
    if (!image.isEmpty()) return { popup, icon: image.resize({ width: 32, height: 32 }).toDataURL() }
  } catch {}
  return { popup }
}

export function showPopup(
  owner: BrowserWindow,
  session: Session,
  extension: Extension,
  tab: WebContents | undefined,
  anchor: Box,
  options: () => void,
) {
  const m = extension.manifest
  const action = m.action ?? m.browser_action ?? m.page_action
  const url = new URL(action.default_popup, extension.url)
  if (url.protocol !== 'chrome-extension:' || url.hostname !== extension.id) throw Error('Invalid popup URL')
  const bounds = owner.getContentBounds()
  const zoom = owner.webContents.getZoomFactor()
  const right = bounds.x + Math.round((anchor.x + anchor.width) * zoom)
  const bottom = bounds.y + Math.round((anchor.y + anchor.height) * zoom) + 4
  const area = screen.getDisplayNearestPoint({ x: right, y: bottom }).workArea
  const win = new BrowserWindow({
    parent: owner,
    frame: false,
    show: false,
    width: 300,
    height: 32,
    resizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: owner.isAlwaysOnTop(),
    webPreferences: {
      session,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'popup-preload.cjs'),
    },
  })
  const wc = win.webContents
  wc.ipc.on('popup-tab', (event) => {
    if (!tab || tab.isDestroyed()) {
      event.returnValue = { id: -1 }
      return
    }
    const page = webUrl(tab.getURL())
    event.returnValue =
      page && m.permissions?.includes('activeTab')
        ? { id: tab.id, url: page.href, title: tab.getTitle() }
        : { id: tab.id }
  })
  const dismiss = () => {
    if (!win.isDestroyed()) win.destroy()
  }
  const unload = (_: Electron.Event, ext: Extension) => {
    if (ext.id === extension.id) dismiss()
  }
  session.extensions.on('extension-unloaded', unload)
  owner.on('move', dismiss)
  owner.on('resize', dismiss)
  tab?.once('destroyed', dismiss)
  tab?.once('did-navigate', dismiss)
  win.once('closed', () => {
    session.extensions.off('extension-unloaded', unload)
    owner.off('move', dismiss)
    owner.off('resize', dismiss)
    tab?.off('destroyed', dismiss)
    tab?.off('did-navigate', dismiss)
  })
  win.once('blur', dismiss)
  wc.on('before-input-event', (_, input) => {
    if (input.key === 'Escape' && input.type === 'keyDown') dismiss()
  })
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  const restrict = (event: Electron.Event<{ url: string }>) => {
    if (!event.url.startsWith(extension.url)) event.preventDefault()
  }
  wc.on('will-navigate', restrict)
  wc.on('will-redirect', restrict)
  wc.ipc.on('popup-options', () => {
    options()
    dismiss()
  })
  wc.ipc.on('popup-size', (_, w, h) => {
    if (!Number.isFinite(w) || !Number.isFinite(h)) return
    const width = Math.min(area.width, 800, Math.max(25, Math.ceil(w)))
    const height = Math.min(area.height, 600, Math.max(25, Math.ceil(h)))
    const above = bottom - Math.round(anchor.height * zoom) - 8 - height
    const y = bottom + height > area.y + area.height && above >= area.y ? above : bottom
    win.setBounds({
      x: Math.max(area.x, Math.min(right - width, area.x + area.width - width)),
      y: Math.max(area.y, Math.min(y, area.y + area.height - height)),
      width,
      height,
    })
    if (!win.isVisible() && owner.isVisible()) win.show()
  })
  void win.loadURL(url.href).catch(dismiss)
  return win
}
