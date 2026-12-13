import { app, BrowserWindow, nativeTheme, screen } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { fitWindow, loadKoffi } from './visibility'

export function windowPlacement(file: string) {
  const primary = screen.getPrimaryDisplay().workArea
  const width = Math.min(1510, primary.width)
  const height = Math.min(952, primary.height)
  let bounds = {
    x: primary.x + Math.floor((primary.width - width) / 2),
    y: primary.y + Math.floor((primary.height - height) / 2),
    width,
    height,
  }
  let maximized = false
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    const { x, y, width, height } = saved
    if ([x, y, width, height].every(Number.isSafeInteger) && width > 0 && height > 0) {
      bounds = fitWindow(
        { x, y, width: Math.max(780, width), height: Math.max(560, height) },
        screen.getAllDisplays().map((d) => d.workArea),
      )
      maximized = saved.maximized === true
    }
  } catch {
    // First launch or an unreadable local placement file.
  }
  return { bounds, maximized }
}

export function rememberWindow(win: BrowserWindow, file: string) {
  const initial = win.getBounds()
  let maximized = win.isMaximized()
  // A frameless window can leave the work-area size without emitting
  // unmaximize. Keep the last real state through minimization.
  function readMaximized() {
    if (win.isMinimized()) return
    const current = win.isMaximized()
    if (maximized === current) return
    maximized = current
    win.webContents.send('signal', { type: 'maximized', key: '', value: maximized ? '1' : '0' })
  }
  win
    .on('maximize', readMaximized)
    .on('unmaximize', readMaximized)
    .on('resize', readMaximized)
    .on('restore', readMaximized)
  win.once('close', () => {
    try {
      // On Windows an initial rect matching the work area counts as
      // maximized even before a non-empty normal rect has been recorded.
      readMaximized()
      const normal = win.getNormalBounds()
      const bounds = normal.width > 0 && normal.height > 0 ? normal : initial
      fs.writeFileSync(file, JSON.stringify({ ...bounds, maximized }))
    } catch {
      console.warn('Could not save the window position')
    }
  })
}

// Only the local deck renderer can create a panel. X views have their own
// deny-by-default window handler and never receive the deck's preload API.
const sizes: Record<string, [number, number]> = {
  settings: [800, 680],
  storage: [660, 700],
  help: [540, 560],
  add: [570, 630],
  decks: [520, 460],
  edit: [555, 680],
  login: [660, 786],
  search: [690, 760],
  compose: [660, 640],
  detail: [540, 660],
  picture: [900, 720],
}

export class PanelWindows {
  readonly children = new Map<string, BrowserWindow>()
  constructor(
    private main: BrowserWindow,
    test: boolean,
    onClose: (win: BrowserWindow) => void,
  ) {
    const wc = main.webContents
    wc.setWindowOpenHandler(({ url, frameName }) => {
      const key = frameName.slice(5)
      const kind = key.startsWith('edit-') ? 'edit' : key
      if (url !== 'about:blank' || !frameName.startsWith('deck-') || !Object.hasOwn(sizes, kind))
        return { action: 'deny' }
      const bounds = main.getBounds()
      const work = screen.getDisplayMatching(bounds).workArea
      const [w, h] = sizes[kind]
      const width = Math.min(w, work.width),
        height = Math.min(h, work.height)
      const offset = (this.children.size % 5) * 24
      const x = Math.max(
        work.x,
        Math.min(work.x + work.width - width, bounds.x + Math.round((bounds.width - width) / 2) + offset),
      )
      const y = Math.max(
        work.y,
        Math.min(work.y + work.height - height, bounds.y + Math.round((bounds.height - height) / 2) + offset),
      )
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: main,
          modal: false,
          frame: false,
          show: !test,
          alwaysOnTop: main.isAlwaysOnTop(),
          x,
          y,
          width,
          height,
          minWidth: Math.min(width, kind === 'settings' ? 680 : 480),
          minHeight: Math.min(height, 360),
          icon: path.join(__dirname, 'app.ico'),
          backgroundColor: nativeTheme.shouldUseDarkColors ? '#0e1218' : '#f4f6f9',
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            webSecurity: true,
            navigateOnDragDrop: false,
          },
        },
      }
    })
    wc.on('did-create-window', (child, { frameName }) => {
      const key = frameName.slice(5)
      this.children.set(key, child)
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      child.webContents.on('will-navigate', (e) => e.preventDefault())
      if (test) child.webContents.setBackgroundThrottling(false)
      child.once('close', () => {
        if (this.children.get(key) === child) this.children.delete(key)
        onClose(child)
      })
    })
  }
  setOnTop(value: boolean) {
    this.main.setAlwaysOnTop(value)
    for (const child of this.children.values()) child.setAlwaysOnTop(value)
  }
  get settings() {
    return this.children.get('storage') || this.children.get('settings') || this.main
  }
}

// Drag regions don't reliably deliver DOM or non-client move/leave events.
// Check the actual window under the cursor, including when a dialog covers the bar.
export function watchCaption(win: BrowserWindow, height: () => number) {
  if (process.platform !== 'win32') return
  const koffi = loadKoffi(app.isPackaged)
  const user = koffi.load('user32.dll')
  const point = koffi.struct({ x: 'int32_t', y: 'int32_t' })
  const windowAt = user.func('WindowFromPoint', 'void *', [point])
  const ancestor = user.func('void *GetAncestor(void *hwnd, uint32_t flags)')
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE()
  let moving = false
  let previous = 'leave'
  function send(value: string) {
    if (value === previous) return
    previous = value
    win.webContents.send('signal', { type: 'caption', key: '', value })
  }
  const timer = setInterval(() => {
    const bar = height()
    if (!bar || moving || !win.isVisible() || win.isMinimized()) return send('leave')
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()
    const x = cursor.x - bounds.x,
      y = cursor.y - bounds.y
    if (x < 0 || x >= bounds.width || y < 0 || y >= bar) return send('leave')
    const target = windowAt(screen.dipToScreenPoint(cursor))
    send(target && ancestor(target, 2) === hwnd ? String(x) : 'leave') // GA_ROOT
  }, 50)
  win.once('closed', () => clearInterval(timer))
  // Transparent Windows frames omit the default title-bar double click.
  win.hookWindowMessage(0x00a3, (hit) => {
    if (hit.readUInt32LE() === 2) win.webContents.send('signal', { type: 'captionDoubleClick', key: '' })
  }) // WM_NCLBUTTONDBLCLK, HTCAPTION
  win.hookWindowMessage(0x0231, () => {
    moving = true
    send('leave')
  }) // WM_ENTERSIZEMOVE
  win.hookWindowMessage(0x0232, () => {
    moving = false
  }) // WM_EXITSIZEMOVE
}
