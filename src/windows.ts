import { app, BrowserWindow, screen } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fitWindow, loadKoffi, moveBetweenDisplays, restoreWindow, type DisplayArea } from './visibility'
import type { State } from './model'

type Position = Electron.Rectangle & { maximized: boolean; display?: DisplayArea }

function displayOf(bounds: Electron.Rectangle): DisplayArea {
  const { id, workArea } = screen.getDisplayMatching(bounds)
  return { id, workArea }
}

// Keep the native subclass loaded until all of our HWNDs have been destroyed.
function loadWindowHelpers() {
  const dir = app.isPackaged
    ? process.resourcesPath
    : path.join(__dirname, '../node_modules/.cache/timelinedeck', process.arch)
  const dll = loadKoffi(app.isPackaged).load(path.join(dir, 'window.dll'))
  return {
    beginMove: dll.func('void BeginCaptionMove(void *hwnd, uint32_t width, uint32_t height)'),
    endMove: dll.func('void EndCaptionMove(void *hwnd)'),
    watch: dll.func('unsigned int WatchActivation(void *hwnd)'),
    behind: dll.func('int BehindWindow(void *hwnd)'),
    consume: dll.func('void ConsumeActivation(void *hwnd)'),
    detachTrayIME: dll.func('void DetachTrayIME(void)'),
  }
}
let native: ReturnType<typeof loadWindowHelpers> | undefined
export function detachTrayIME() {
  if (process.platform !== 'win32') return
  native ??= loadWindowHelpers()
  native.detachTrayIME()
}

// Only the foreground deck can pass the first click to an X page.
export function guardsPageClicks(win: BrowserWindow) {
  if (process.platform !== 'win32') return win.isVisible() && !win.isFocused()
  native ??= loadWindowHelpers()
  return !!native.behind(win.getNativeWindowHandle().readBigUInt64LE())
}

export function activateOnFirstClick(win: BrowserWindow, pageClick?: (x: number, y: number) => boolean) {
  if (process.platform !== 'win32' || win.isDestroyed()) return
  native ??= loadWindowHelpers()
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE()
  const message = native.watch(hwnd)
  if (!message) return console.warn('Could not set Windows click activation behavior')
  if (pageClick)
    win.hookWindowMessage(message, (x, y) => {
      if (!win.isDestroyed() && pageClick(x.readInt32LE(), y.readInt32LE())) native!.consume(hwnd)
    })
}

// Keep the open set separate from the deck definitions. Closing a window
// removes it from the next launch without deleting its deck or last bounds.
export class WindowPositions {
  private positions = new Map<string, Position>()
  open: string[]
  constructor(
    private file: string,
    state: State,
  ) {
    this.open = [state.active]
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!Array.isArray(saved.open)) {
        this.positions.set(state.active, saved)
        return
      }
      const ids = new Set(state.decks.map((d) => d.id))
      const open = [...new Set<string>(saved.open)].filter((id) => ids.has(id))
      if (open.length) this.open = open
      // A demo-only first launch might not have written deck.json yet.
      else if (!state.profiles.length && saved.open.length === 1 && saved.positions?.[saved.open[0]])
        this.positions.set(state.active, saved.positions[saved.open[0]])
      for (const id of ids) if (saved.positions?.[id]) this.positions.set(id, saved.positions[id])
    } catch {
      // First launch or an unreadable local placement file.
    }
  }
  remember(id: string, position: Position) {
    this.positions.set(id, position)
  }
  save(open: string[], state: State) {
    if (!open.length) return
    this.open = open
    for (const id of this.positions.keys()) if (!state.decks.some((d) => d.id === id)) this.positions.delete(id)
    try {
      const tmp = this.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ open, positions: Object.fromEntries(this.positions) }))
      fs.renameSync(tmp, this.file)
    } catch {
      console.warn('Could not save the window positions')
    }
  }
  switchTo(id: string, current: Position, minimum: number) {
    // Switching in place is not startup recovery. Refitting a live window
    // to the work area can move it and accidentally turn it into a maximized one.
    const saved = this.positions.get(id)
    const target = validPosition(saved) ? saved : current
    const area = screen.getDisplayMatching(current).workArea
    const width = Math.min(Math.max(minimum, target.width), Math.max(current.width, area.width))
    const height = Math.min(Math.max(560, target.height), Math.max(current.height, area.height))
    return { bounds: { x: current.x, y: current.y, width, height }, maximized: target.maximized === true }
  }
  placement(id: string, minimum: number, origin?: BrowserWindow) {
    const saved = this.positions.get(id)
    if (!saved && origin) {
      const { x, y, width, height } = origin.getBounds()
      const area = screen.getDisplayMatching(origin.getBounds()).workArea
      return windowPlacement(minimum, {
        x: x + 32,
        y: y + 32,
        width: Math.min(width, Math.round(area.width * 0.85)),
        height: Math.min(height, Math.round(area.height * 0.85)),
        maximized: false,
      })
    }
    return windowPlacement(minimum, saved)
  }
}

function validPosition(saved?: Position): saved is Position {
  return (
    !!saved &&
    [saved.x, saved.y, saved.width, saved.height].every(Number.isSafeInteger) &&
    saved.width > 0 &&
    saved.height > 0
  )
}

function windowPlacement(minimum: number, saved?: Position) {
  const primary = screen.getPrimaryDisplay().workArea
  const width = Math.min(Math.max(minimum, 1510), primary.width)
  const height = Math.min(952, primary.height)
  let bounds = {
    x: primary.x + Math.floor((primary.width - width) / 2),
    y: primary.y + Math.floor((primary.height - height) / 2),
    width,
    height,
  }
  let maximized = false
  if (validPosition(saved)) {
    const { x, y, width, height } = saved
    bounds = restoreWindow(
      { x, y, width: Math.max(minimum, width), height: Math.max(560, height) },
      saved.display,
      screen.getAllDisplays(),
    )
    maximized = saved.maximized === true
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

function normalBounds(bounds: Electron.Rectangle, minimum: number) {
  if (process.platform !== 'win32' || !fillsArea(bounds)) return bounds
  // Old placement files may contain only the maximized rectangle.
  const area = screen.getDisplayMatching(bounds).workArea
  const width = Math.min(area.width, Math.max(minimum, Math.round(area.width * 0.85)))
  const height = Math.min(area.height, Math.max(560, Math.round(area.height * 0.85)))
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  }
}

export function rememberWindow(win: BrowserWindow) {
  const windows = process.platform === 'win32'
  const user = windows ? loadKoffi(app.isPackaged).load('user32.dll') : undefined
  const isZoomed = user?.func('int IsZoomed(void *hwnd)')
  const getWindowRect = user?.func('int GetWindowRect(void *hwnd, _Out_ int32_t *rect)')
  const rect = Buffer.alloc(16)
  const handle = windows ? win.getNativeWindowHandle().readBigUInt64LE() : undefined
  let normal = normalBounds(win.getBounds(), win.getMinimumSize()[0])
  let pixels: (Electron.Size & { scale: number }) | undefined
  let display = displayOf(normal)
  let maximized = current()
  let settle: NodeJS.Timeout | undefined
  function current() {
    return win.isMaximized() || !!isZoomed?.(handle) || (windows && fillsArea(win.getBounds()))
  }
  function sync() {
    if (win.isDestroyed() || win.isMinimized()) return
    const next = current()
    const bounds = win.getBounds()
    const { id, workArea, scaleFactor: scale } = screen.getDisplayMatching(bounds)
    const target = { id, workArea }
    if (!next) {
      normal = bounds
      pixels = undefined
      // getBounds rounds both edges outwards. Measure the size independently
      // of the origin and keep exact pixels across a maximize/restore cycle.
      if (scale > 1 && getWindowRect?.(handle, rect)) {
        const width = rect.readInt32LE(8) - rect.readInt32LE(0)
        const height = rect.readInt32LE(12) - rect.readInt32LE(4)
        pixels = { width, height, scale }
        normal.width = Math.floor(width / scale)
        normal.height = Math.floor(height / scale)
      }
    } else if (
      target.id !== display.id ||
      target.workArea.x !== display.workArea.x ||
      target.workArea.y !== display.workArea.y ||
      target.workArea.width !== display.workArea.width ||
      target.workArea.height !== display.workArea.height
    ) {
      // Win+Shift+Arrow moves a maximized window without an unmaximize event.
      const moved = moveBetweenDisplays(normal, display.workArea, target.workArea)
      normal = normalBounds(fitWindow(moved, [target.workArea]), win.getMinimumSize()[0])
      pixels = undefined
    }
    display = target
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
  function position() {
    sync()
    return { ...normal, maximized, display }
  }
  function place(bounds: Electron.Rectangle, size?: Electron.Size) {
    native ??= loadWindowHelpers()
    native.beginMove(handle, size?.width ?? 0, size?.height ?? 0)
    try {
      win.setBounds(bounds)
    } finally {
      native.endMove(handle)
    }
  }
  function restore(bounds: Electron.Rectangle) {
    const size = pixels
    win.unmaximize()
    if (size && size.scale === screen.getDisplayMatching(bounds).scaleFactor) place(bounds, size)
    else if (windows) win.setBounds(bounds)
    changed()
  }
  return {
    position,
    doubleClickTime: user?.func('uint32_t GetDoubleClickTime()')() as number | undefined,
    setMinimum(minimum: number) {
      const [width, height] = win.getMinimumSize()
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const required = Math.min(minimum, area.width)
      if (width === required) return
      const before = position()
      win.setMinimumSize(required, height)
      if (before.width < required) {
        const placed = windowPlacement(required, before)
        normal = placed.bounds
        pixels = undefined
        if (!before.maximized) win.setBounds(normal)
      }
    },
    switchTo({ bounds, maximized: zoom }: ReturnType<typeof windowPlacement>, minimum: number) {
      if (current()) win.unmaximize()
      win.setMinimumSize(Math.min(minimum, bounds.width), Math.min(560, bounds.height))
      win.setBounds(bounds)
      normal = normalBounds(bounds, minimum)
      pixels = undefined
      display = displayOf(normal)
      if (zoom) win.maximize()
      changed()
    },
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
      const bounds = { ...normal, x: left, y: top }
      if (maximized) return restore(bounds)
      // Electron's setPosition round-trips the size through integer DIPs.
      // At fractional scale that can add pixels on every pointer move.
      place(bounds)
    },
  }
}

const sizes: Record<string, [number, number]> = {
  settings: [800, 680],
  storage: [660, 700],
  help: [540, 560],
  add: [570, 630],
  edit: [555, 680],
  login: [660, 786],
  search: [690, 760],
  compose: [660, 640],
  detail: [540, 660],
  picture: [900, 720],
}

export function panelBounds(kind: string, origin: BrowserWindow | undefined, count: number) {
  if (!Object.hasOwn(sizes, kind)) throw Error('Invalid panel')
  const bounds = origin?.getBounds() ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const work = screen.getDisplayMatching(bounds).workArea
  const [w, h] = sizes[kind]
  const width = Math.min(w, work.width),
    height = Math.min(h, work.height)
  const offset = (count % 5) * 24
  return {
    x: Math.max(
      work.x,
      Math.min(work.x + work.width - width, bounds.x + Math.round((bounds.width - width) / 2) + offset),
    ),
    y: Math.max(
      work.y,
      Math.min(work.y + work.height - height, bounds.y + Math.round((bounds.height - height) / 2) + offset),
    ),
    width,
    height,
    minWidth: Math.min(width, kind === 'settings' ? 680 : 480),
    minHeight: Math.min(height, 360),
  }
}

// Drag regions don't reliably deliver DOM or non-client move/leave events.
// Check the actual window under the cursor, including when a dialog covers the bar.
export function watchCaption(
  win: BrowserWindow,
  height: () => number,
  showingNumbers: () => boolean,
  clearNumbers: () => void,
) {
  if (process.platform !== 'win32') return
  const koffi = loadKoffi(app.isPackaged)
  const user = koffi.load('user32.dll')
  const point = koffi.struct({ x: 'int32_t', y: 'int32_t' })
  const keyState = user.func('int16_t GetAsyncKeyState(int key)')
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
    // A guest can lose the key-up event while parked or replaced during refresh.
    if (showingNumbers() && !(keyState(0x11) & 0x8000)) clearNumbers() // VK_CONTROL
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()
    const x = cursor.x - bounds.x,
      y = cursor.y - bounds.y
    if (x < 0 || x >= bounds.width || y < 0 || y >= bar) return send('leave')
    const target = windowAt(screen.dipToScreenPoint(cursor))
    send(target && ancestor(target, 2) === hwnd ? String(x) : 'leave') // GA_ROOT
  }, 50)
  win.once('closed', () => clearInterval(timer))
  win.hookWindowMessage(0x0231, () => {
    moving = true
    send('leave')
  }) // WM_ENTERSIZEMOVE
  win.hookWindowMessage(0x0232, () => {
    moving = false
  }) // WM_EXITSIZEMOVE
}
