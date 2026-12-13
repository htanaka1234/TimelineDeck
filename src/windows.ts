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

// On Windows a transparent, frameless window can fill the work area
// without being natively zoomed. Allow for DPI rounding and auto-hide gaps.
function fillsArea(bounds: Electron.Rectangle) {
  const area = screen.getDisplayMatching(bounds).workArea
  return (
    Math.abs(bounds.x - area.x) <= 2 &&
    Math.abs(bounds.y - area.y) <= 2 &&
    Math.abs(bounds.width - area.width) <= 2 &&
    Math.abs(bounds.height - area.height) <= 2
  )
}

function normalBounds(bounds: Electron.Rectangle) {
  if (process.platform !== 'win32' || !fillsArea(bounds)) return bounds
  // Old placement files may contain only the maximized rectangle.
  const area = screen.getDisplayMatching(bounds).workArea
  const width = Math.min(area.width, Math.max(780, Math.round(area.width * 0.85)))
  const height = Math.min(area.height, Math.max(560, Math.round(area.height * 0.85)))
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  }
}

export function rememberWindow(win: BrowserWindow, file: string) {
  const windows = process.platform === 'win32'
  const isZoomed = windows
    ? loadKoffi(app.isPackaged).load('user32.dll').func('int IsZoomed(void *hwnd)')
    : undefined
  const handle = windows ? win.getNativeWindowHandle().readBigUInt64LE() : undefined
  let normal = normalBounds(win.getBounds())
  let maximized = current()
  let settle: NodeJS.Timeout | undefined
  function current() {
    return win.isMaximized() || !!isZoomed?.(handle) || (windows && fillsArea(win.getBounds()))
  }
  function sync() {
    if (win.isDestroyed() || win.isMinimized()) return
    const next = current()
    if (!next) normal = win.getBounds()
    if (maximized === next) return
    maximized = next
    win.webContents.send('signal', { type: 'maximized', key: '', value: maximized ? '1' : '0' })
  }
  function changed() {
    sync()
    // Some native resize events precede the final bounds and state.
    clearTimeout(settle)
    settle = setTimeout(sync, 100)
  }
  win
    .on('maximize', changed)
    .on('unmaximize', changed)
    .on('resize', changed)
    .on('move', changed)
    .on('restore', changed)
  win.once('closed', () => clearTimeout(settle))
  win.once('close', () => {
    try {
      sync()
      fs.writeFileSync(file, JSON.stringify({ ...normal, maximized }))
    } catch {
      console.warn('Could not save the window position')
    }
  })
  function restore(bounds: Electron.Rectangle) {
    win.unmaximize()
    if (windows) win.setBounds(bounds)
    changed()
  }
  return {
    isMaximized: () => (win.isMinimized() ? maximized : current()),
    toggle() {
      sync()
      if (maximized) restore(normal)
      else {
        win.maximize()
        changed()
      }
    },
    drag(x: number, y: number, fraction: number, offset: number) {
      if (
        !windows ||
        ![x, y, fraction, offset].every(Number.isFinite) ||
        fraction < 0 ||
        fraction > 1 ||
        offset < 0 ||
        offset > 60
      )
        return
      const left = Math.round(x - normal.width * fraction)
      const top = Math.round(y - offset)
      if (maximized) restore({ ...normal, x: left, y: top })
      else win.setPosition(left, top)
    },
  }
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
      // Keep account setup and its optional column picker above Settings.
      const accountFlow = key === 'login' || (key === 'add' && this.children.has('login'))
      const parent = accountFlow ? (this.children.get('settings') ?? main) : main
      const bounds = parent.getBounds()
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
          parent,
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
      if (key === 'settings') {
        const login = this.children.get('login')
        if (login && !login.isDestroyed()) login.setParentWindow(child)
      }
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      child.webContents.on('will-navigate', (e) => e.preventDefault())
      if (test) child.webContents.setBackgroundThrottling(false)
      const detach = () => {
        if (this.children.get(key) !== child) return
        this.children.delete(key)
        if (main.isDestroyed() || child.isDestroyed()) return
        if (key === 'settings') {
          for (const panel of child.getChildWindows()) {
            if (!panel.isDestroyed()) panel.setParentWindow(main)
          }
        }
        onClose(child)
      }
      // A popup closed with window.close() can skip the native close
      // event. Move its dependents before the owner window is destroyed.
      child.once('close', detach)
      child.webContents.once('destroyed', detach)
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
