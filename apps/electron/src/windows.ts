import { BaseWindow, type BrowserWindow, screen, View } from 'electron'
import { isMac, isWindows } from '@timelinedeck/platform/native'
import {
  captionInput,
  enterSizeMove,
  exitSizeMove,
  windowHelpers,
  windowMetrics,
} from '@timelinedeck/platform/window'
import { usesShortcut, type Shortcuts } from '@timelinedeck/core/shortcuts'
import { nativeResources } from './environment'
import { workAreaFit } from '@timelinedeck/platform/mac-window'
import {
  fillsArea,
  fitWindow,
  minimumDeckHeight,
  moveBetweenDisplays,
  normalBounds,
  windowPlacement,
  type Position,
  type DisplayArea,
} from '@timelinedeck/core/geometry'

function displayOf(bounds: Electron.Rectangle): DisplayArea {
  const { id, workArea } = screen.getDisplayMatching(bounds)
  return { id, workArea }
}

export function isBackgroundDeck(win: BrowserWindow) {
  if (!isWindows) return win.isVisible() && !win.isFocused()
  const native = windowHelpers(nativeResources)
  return !!native.behind(win.getNativeWindowHandle().readBigUInt64LE())
}

export function activateOnFirstClick(
  win: BrowserWindow,
  pageClick?: (x: number, y: number, wheel: boolean) => boolean,
) {
  if (!isWindows || win.isDestroyed()) return
  const native = windowHelpers(nativeResources)
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE()
  const message = native.watch(hwnd)
  if (!message) return console.warn('Could not set Windows click activation behavior')
  if (pageClick)
    win.hookWindowMessage(message, (wheel, point) => {
      if (!win.isDestroyed() && pageClick(point.readInt16LE(), point.readInt16LE(2), !!wheel.readUInt32LE()))
        native.consume(hwnd)
    })
}

export function deckOutline(bounds: Electron.Rectangle) {
  const window = new BaseWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
  })
  window.setIgnoreMouseEvents(true)
  window.contentView.setBackgroundColor('#2640a9ff')
  const edges = Array.from({ length: 4 }, () => {
    const edge = new View()
    edge.setBackgroundColor('#40a9ff')
    window.contentView.addChildView(edge)
    return edge
  })
  function resize({ width, height }: Electron.Rectangle) {
    edges[0].setBounds({ x: 0, y: 0, width, height: 3 })
    edges[1].setBounds({ x: 0, y: height - 3, width, height: 3 })
    edges[2].setBounds({ x: 0, y: 0, width: 3, height })
    edges[3].setBounds({ x: width - 3, y: 0, width: 3, height })
  }
  resize(bounds)
  window.showInactive()
  return {
    move(next: Electron.Rectangle) {
      if (window.isDestroyed()) return
      if (bounds.width !== next.width || bounds.height !== next.height) resize(next)
      else if (bounds.x === next.x && bounds.y === next.y) return
      window.setBounds(next)
      bounds = next
    },
    destroy() {
      if (!window.isDestroyed()) window.destroy()
    },
  }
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
  const placement = windowPlacement(minimum, screen.getPrimaryDisplay().workArea, screen.getAllDisplays(), saved)
  const bounds = restoreBounds(placement.bounds, minimum)
  return bounds === placement.bounds ? placement : { bounds, maximized: true }
}

function restoreBounds(bounds: Electron.Rectangle, minimum: number) {
  return isWindows ? normalBounds(bounds, screen.getDisplayMatching(bounds).workArea, minimum) : bounds
}

const moving = new WeakSet<BrowserWindow>()

export function fullscreenKey(
  event: Electron.Event,
  input: Electron.Input,
  shortcuts: Shortcuts | undefined,
  toggle?: () => void,
) {
  const { key, control: ctrlKey, meta: metaKey, shift: shiftKey, alt: altKey, isComposing } = input
  if (!toggle || !usesShortcut('fullscreen', { key, ctrlKey, metaKey, shiftKey, altKey, isComposing }, shortcuts))
    return
  event.preventDefault()
  if (input.type === 'keyDown' && !input.isAutoRepeat) toggle()
}

export function watchWorkArea(win: BrowserWindow, deckMinimum?: () => number, fullscreen?: () => boolean) {
  if (!isWindows && !isMac) return
  const metrics = isWindows
    ? windowMetrics(win.getNativeWindowHandle().readBigUInt64LE(), nativeResources)
    : undefined
  const [initialWidth, initialHeight] = win.getMinimumSize()
  const macFit = isMac ? workAreaFit(adjust, nativeResources.loadMacWindow().primaryButtonDown) : undefined
  let fit: NodeJS.Timeout | undefined
  function schedule() {
    if (macFit) return macFit.schedule()
    clearTimeout(fit)
    // Windows may commit a snap after WM_EXITSIZEMOVE.
    fit = setTimeout(adjust, 100)
  }

  function adjust() {
    if (win.isDestroyed() || moving.has(win) || win.isMinimized() || fullscreen?.() || win.isFullScreen()) return
    if (metrics ? metrics.zoomed() || win.isSnapped() : !win.isVisible() || win.isMaximized()) return
    const bounds = win.getBounds()
    const { id, workArea, scaleFactor } = screen.getDisplayMatching(bounds)
    const width = Math.min(deckMinimum?.() ?? initialWidth, workArea.width)
    const height = Math.min(deckMinimum ? minimumDeckHeight : initialHeight, workArea.height)
    const [minWidth, minHeight] = win.getMinimumSize()
    if (minWidth !== width || minHeight !== height) win.setMinimumSize(width, height)

    const across = fitWindow(
      bounds,
      screen.getAllDisplays().map((d) => d.workArea),
    )
    if (across === bounds) return
    const fixed = screen.getDisplayMatching(across).id === id ? across : fitWindow(bounds, [workArea])
    const size = scaleFactor > 1 ? metrics?.size() : undefined
    if (!metrics || !size) return win.setBounds(fixed)
    const exact = {
      width: fixed.width === bounds.width ? size.width : Math.round(fixed.width * scaleFactor),
      height: fixed.height === bounds.height ? size.height : Math.round(fixed.height * scaleFactor),
    }
    metrics.move(exact, () => win.setBounds(fixed))
  }

  function displayChanged(_event: Electron.Event, _display: Electron.Display, changes: string[]) {
    if (changes.some((key) => key === 'workArea' || key === 'bounds' || key === 'scaleFactor')) schedule()
  }
  if (isWindows) {
    win.hookWindowMessage(enterSizeMove, () => moving.add(win))
    win.hookWindowMessage(exitSizeMove, () => {
      moving.delete(win)
      schedule()
    })
  } else {
    win.on('move', schedule).on('resize', schedule).on('leave-full-screen', schedule)
  }
  function restored() {
    if (win.isVisible()) schedule()
  }
  win.on('unmaximize', restored).on('restore', restored)
  screen.on('display-metrics-changed', displayChanged).on('display-removed', schedule)
  win.once('closed', () => {
    macFit?.stop()
    clearTimeout(fit)
    screen.off('display-metrics-changed', displayChanged).off('display-removed', schedule)
  })
  return metrics
}

export function rememberWindow(win: BrowserWindow, shortcuts: () => Shortcuts | undefined) {
  let fullscreen = win.isFullScreen()
  let transitioning = false
  let switched: Electron.Rectangle | undefined
  const fullscreenPlacement = () => fullscreen || transitioning || win.isFullScreen()
  let minimumWidth = win.getMinimumSize()[0]
  const metrics = watchWorkArea(win, () => minimumWidth, fullscreenPlacement)
  const standard = metrics?.standard() ? metrics : undefined
  let normal = win.getBounds()
  let pixels: (Electron.Size & { scale: number }) | undefined
  let display = displayOf(normal)
  let maximized = current()
  let settle: NodeJS.Timeout | undefined
  function maximize(zoom: boolean) {
    if (standard && win.isVisible()) standard.setMaximized(zoom)
    else if (zoom) win.maximize()
    else win.unmaximize()
  }
  function current() {
    if (standard && win.isVisible()) return standard.zoomed()
    const bounds = win.getBounds()
    return (
      win.isMaximized() ||
      (!!metrics && (metrics.zoomed() || fillsArea(bounds, screen.getDisplayMatching(bounds).workArea)))
    )
  }
  function sync() {
    if (win.isDestroyed() || win.isMinimized() || fullscreenPlacement()) return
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
    setMaximized(next)
  }
  function setMaximized(next: boolean) {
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
    if (standard && win.isVisible()) standard.setMaximized(false)
    else {
      win.unmaximize()
      if (metrics && size && size.scale === screen.getDisplayMatching(bounds).scaleFactor)
        metrics.move(size, () => win.setBounds(bounds))
      else if (metrics) win.setBounds(bounds)
    }
    changed()
  }
  function setMinimum(minimum: number) {
    minimumWidth = minimum
    if (fullscreenPlacement()) return
    const [width, height] = win.getMinimumSize()
    const area = screen.getDisplayMatching(win.getBounds()).workArea
    const required = Math.min(minimum, area.width)
    if (width === required) return
    const before = position()
    win.setMinimumSize(required, height)
    if (before.width < required) {
      normal = windowPlacement(required, area, screen.getAllDisplays(), before).bounds
      pixels = undefined
      if (!before.maximized) win.setBounds(normal)
    }
  }
  function applyPlacement(bounds: Electron.Rectangle, zoom: boolean) {
    if (current()) maximize(false)
    win.setMinimumSize(Math.min(minimumWidth, bounds.width), Math.min(minimumDeckHeight, bounds.height))
    win.setBounds(bounds)
    rememberBounds(bounds)
    if (zoom) maximize(true)
  }
  function rememberBounds(bounds: Electron.Rectangle) {
    normal = restoreBounds(bounds, minimumWidth)
    pixels = undefined
    display = displayOf(normal)
  }
  function fullscreenChanged(value: boolean) {
    fullscreen = value
    transitioning = false
    if (!value) {
      if (switched) {
        const bounds = switched
        switched = undefined
        applyPlacement(bounds, maximized)
      } else {
        if (isWindows && maximized) maximize(true)
        setMinimum(minimumWidth)
      }
      changed()
    }
    win.webContents.send('signal', { type: 'fullscreen', key: '', value: value ? '1' : '0' })
  }
  win.on('enter-full-screen', () => fullscreenChanged(true))
  win.on('leave-full-screen', () => fullscreenChanged(false))
  function toggleFullscreen() {
    if (transitioning || win.isDestroyed() || win.isMinimized()) return
    sync()
    transitioning = true
    const enter = !fullscreen
    if (isWindows && enter && maximized) restore(normal)
    win.setFullScreen(enter)
  }
  win.webContents.on('before-input-event', (event, input) =>
    fullscreenKey(event, input, shortcuts(), toggleFullscreen),
  )
  return {
    position,
    drag() {
      if (!fullscreenPlacement()) metrics?.drag()
    },
    maximize() {
      maximize(true)
      changed()
    },
    setMinimum,
    switchTo({ bounds, maximized: zoom }: ReturnType<typeof windowPlacement>, minimum: number) {
      minimumWidth = minimum
      if (fullscreenPlacement()) {
        switched = bounds
        rememberBounds(bounds)
        setMaximized(zoom)
        return
      }
      applyPlacement(bounds, zoom)
      changed()
    },
    isMaximized: () => (win.isMinimized() || fullscreenPlacement() ? maximized : current()),
    isFullscreen: () => fullscreen,
    toggleFullscreen,
    toggle() {
      if (fullscreenPlacement()) return
      sync()
      if (maximized) restore(normal)
      else {
        maximize(true)
        changed()
      }
    },
  }
}

// Drag regions don't reliably deliver DOM or non-client move/leave events.
// Check the actual window under the cursor, including when a dialog covers the bar.
export function watchCaption(
  win: BrowserWindow,
  height: () => number,
  sidebarRight: () => number,
  showingNumbers: () => boolean,
  clearNumbers: () => void,
) {
  if (!isWindows) return
  const input = captionInput(win.getNativeWindowHandle().readBigUInt64LE(), nativeResources)
  // Cache only the pixel-to-DIP conversion. The deck or a covering window
  // can move under a stationary pointer between two polls.
  let lastPixel: Electron.Point | undefined
  let lastDip: Electron.Point | undefined
  const invalidate = () => {
    lastPixel = undefined
  }
  screen
    .on('display-added', invalidate)
    .on('display-removed', invalidate)
    .on('display-metrics-changed', invalidate)
  let previous = 'leave'
  let overEdge = false
  let overSidebar: boolean | undefined
  function send(value: string, edge = false) {
    if (edge !== overEdge) {
      overEdge = edge
      win.webContents.send('signal', { type: 'drawer-edge', key: '', value: edge ? 'enter' : 'leave' })
    }
    if (value === previous) return
    previous = value
    win.webContents.send('signal', { type: 'caption', key: '', value })
  }
  // The frame and the title bar swallow the DOM leave, so follow the sidebar by position.
  function trackSidebar(over: boolean) {
    if (over === overSidebar) return
    overSidebar = over
    win.webContents.send('signal', { type: 'sidebar', key: '', value: over ? 'enter' : 'leave' })
  }
  const timer = setInterval(() => {
    const bar = height()
    if (!bar || moving.has(win) || !win.isVisible() || win.isMinimized()) {
      send('leave')
      if (overSidebar) trackSidebar(false)
      return
    }
    // A guest can lose the key-up event while parked or replaced during refresh.
    if (showingNumbers() && !input.controlDown()) clearNumbers()
    const pixel = input.cursor()
    if (!pixel || !lastDip || pixel.x !== lastPixel?.x || pixel.y !== lastPixel.y) {
      lastPixel = pixel
      lastDip = pixel ? screen.screenToDipPoint(pixel) : screen.getCursorScreenPoint()
    }
    const cursor = lastDip
    const bounds = win.getContentBounds()
    const x = cursor.x - bounds.x,
      y = cursor.y - bounds.y
    const resizeBand = 7
    const inSidebar = x >= 0 && x < sidebarRight() && y >= bar && y < bounds.height - resizeBand
    // Another window can cover the sidebar. That only matters when the pointer arrives.
    const physical = () => pixel ?? screen.dipToScreenPoint(cursor)
    trackSidebar(inSidebar && (overSidebar || !!input.contains(physical())))
    if (x < 0 || x >= bounds.width || y < 0) return send('leave')
    if (y >= bar) {
      const atLeft = x < resizeBand && y < bounds.height - resizeBand
      return send('leave', atLeft && !!input.contains(physical()))
    }
    send(input.contains(physical()) ? String(x) : 'leave')
  }, 50)
  win.once('closed', () => {
    clearInterval(timer)
    screen
      .off('display-added', invalidate)
      .off('display-removed', invalidate)
      .off('display-metrics-changed', invalidate)
  })
}
