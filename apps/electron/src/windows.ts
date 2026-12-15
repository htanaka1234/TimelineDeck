import { type BrowserWindow, screen } from 'electron'
import { isWindows } from '@timelinedeck/platform/native'
import { captionInput, fillsArea, normalBounds, windowHelpers, windowMetrics } from '@timelinedeck/platform/window'
import { nativeResources } from './environment'
import {
  fitWindow,
  moveBetweenDisplays,
  windowPlacement,
  type Position,
  type DisplayArea,
} from '@timelinedeck/core/geometry'

function displayOf(bounds: Electron.Rectangle): DisplayArea {
  const { id, workArea } = screen.getDisplayMatching(bounds)
  return { id, workArea }
}

// Only the foreground deck can pass the first click to an X page.
export function guardsPageClicks(win: BrowserWindow) {
  if (!isWindows) return win.isVisible() && !win.isFocused()
  const native = windowHelpers(nativeResources)
  return !!native.behind(win.getNativeWindowHandle().readBigUInt64LE())
}

export function activateOnFirstClick(win: BrowserWindow, pageClick?: (x: number, y: number) => boolean) {
  if (!isWindows || win.isDestroyed()) return
  const native = windowHelpers(nativeResources)
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE()
  const message = native.watch(hwnd)
  if (!message) return console.warn('Could not set Windows click activation behavior')
  if (pageClick)
    win.hookWindowMessage(message, (x, y) => {
      if (!win.isDestroyed() && pageClick(x.readInt32LE(), y.readInt32LE())) native.consume(hwnd)
    })
}

export function placeWindow(minimum: number, saved?: Position, origin?: BrowserWindow) {
  if (!saved && origin) {
    const bounds = origin.getBounds()
    const area = screen.getDisplayMatching(bounds).workArea
    saved = {
      x: bounds.x + 32,
      y: bounds.y + 32,
      width: Math.min(bounds.width, Math.round(area.width * 0.85)),
      height: Math.min(bounds.height, Math.round(area.height * 0.85)),
      maximized: false,
    }
  }
  return windowPlacement(minimum, screen.getPrimaryDisplay().workArea, screen.getAllDisplays(), saved)
}

function restoreBounds(bounds: Electron.Rectangle, minimum: number) {
  return isWindows ? normalBounds(bounds, screen.getDisplayMatching(bounds).workArea, minimum) : bounds
}

export function rememberWindow(win: BrowserWindow) {
  const metrics = isWindows
    ? windowMetrics(win.getNativeWindowHandle().readBigUInt64LE(), nativeResources)
    : undefined
  let normal = restoreBounds(win.getBounds(), win.getMinimumSize()[0])
  let pixels: (Electron.Size & { scale: number }) | undefined
  let display = displayOf(normal)
  let maximized = current()
  let settle: NodeJS.Timeout | undefined
  function current() {
    const bounds = win.getBounds()
    return (
      win.isMaximized() ||
      (!!metrics && (metrics.zoomed() || fillsArea(bounds, screen.getDisplayMatching(bounds).workArea)))
    )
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
      const size = scale > 1 ? metrics?.size() : undefined
      if (size) {
        const { width, height } = size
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
      normal = restoreBounds(fitWindow(moved, [target.workArea]), win.getMinimumSize()[0])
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
  function restore(bounds: Electron.Rectangle) {
    const size = pixels
    win.unmaximize()
    if (metrics && size && size.scale === screen.getDisplayMatching(bounds).scaleFactor)
      metrics.move(size, () => win.setBounds(bounds))
    else if (metrics) win.setBounds(bounds)
    changed()
  }
  return {
    position,
    doubleClickTime: metrics?.doubleClickTime,
    setMinimum(minimum: number) {
      const [width, height] = win.getMinimumSize()
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      const required = Math.min(minimum, area.width)
      if (width === required) return
      const before = position()
      win.setMinimumSize(required, height)
      if (before.width < required) {
        const placed = placeWindow(required, before)
        normal = placed.bounds
        pixels = undefined
        if (!before.maximized) win.setBounds(normal)
      }
    },
    switchTo({ bounds, maximized: zoom }: ReturnType<typeof windowPlacement>, minimum: number) {
      if (current()) win.unmaximize()
      win.setMinimumSize(Math.min(minimum, bounds.width), Math.min(560, bounds.height))
      win.setBounds(bounds)
      normal = restoreBounds(bounds, minimum)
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
        !metrics ||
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
      metrics.move(undefined, () => win.setBounds(bounds))
    },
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
  if (!isWindows) return
  const input = captionInput(win.getNativeWindowHandle().readBigUInt64LE(), nativeResources)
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
    if (showingNumbers() && !input.controlDown()) clearNumbers()
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()
    const x = cursor.x - bounds.x,
      y = cursor.y - bounds.y
    if (x < 0 || x >= bounds.width || y < 0 || y >= bar) return send('leave')
    send(input.contains(screen.dipToScreenPoint(cursor)) ? String(x) : 'leave')
  }, 50)
  win.once('closed', () => clearInterval(timer))
  win.hookWindowMessage(input.enterSizeMove, () => {
    moving = true
    send('leave')
  })
  win.hookWindowMessage(input.exitSizeMove, () => {
    moving = false
  })
}
