import { BrowserWindow, powerMonitor, screen } from 'electron'
import type { Box } from '@timelinedeck/core/model'
import { halfCovered, tileVisible, rectOf } from '@timelinedeck/core/geometry'
import { watchDisplay } from '@timelinedeck/platform/display'
import { isLinux, isMac, isWindows } from '@timelinedeck/platform/native'
import { nativeResources } from './environment'
import { macExposed } from '@timelinedeck/platform/mac-window'

// Keep independent causes: restoring the window cannot undo a screen lock or a sleeping display.
export function watchVisibility(
  win: BrowserWindow,
  change: (paused: boolean, exposed: (box: Box) => boolean) => void,
  test: boolean,
) {
  const mac = isMac ? nativeResources.loadMacWindow() : undefined
  // Only the native macOS fixture observes real window geometry.
  const observe = !test || (!!mac && process.argv.includes('--test-native-visibility'))
  // Wayland cannot report global window coordinates. Views clips each tile locally.
  const poll = observe && !isLinux
  const reasons = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let paused = false
  let exposed: (box: Box) => boolean = () => true
  function notify(blocked: boolean) {
    if (paused && blocked) return
    paused = blocked
    change(paused, exposed)
  }
  function set(reason: string, blocked: boolean) {
    if (blocked) {
      reasons.add(reason)
      clearInterval(timer)
      timer = undefined
      notify(true)
    } else if (reasons.delete(reason) && !reasons.size) {
      if (poll) start()
      else notify(false)
    }
  }
  const lock = () => set('lock', true)
  const unlock = () => set('lock', false)
  const suspend = () => set('sleep', true)
  const resume = () => set('sleep', false)
  powerMonitor.on('suspend', suspend).on('resume', resume)
  if (!isLinux) powerMonitor.on('lock-screen', lock).on('unlock-screen', unlock)
  win.on('minimize', () => set('minimized', true))
  win.on('restore', () => set('minimized', false))
  win.on('hide', () => set('hidden', true))
  win.on('show', () => set('hidden', false))
  if (observe) {
    set('hidden', !win.isVisible())
    set('minimized', win.isMinimized())
  }
  // Hosted runners can report a locked idle session even while exposing a
  // usable WindowServer. Keep the initial power reading out of GUI fixtures.
  if (!test && !isLinux) set('lock', powerMonitor.getSystemIdleState(1) === 'locked')
  const display = isWindows ? watchDisplay(win.getNativeWindowHandle().readBigUInt64LE(), nativeResources) : null
  if (display) {
    win.hookWindowMessage(display.message, (wParam, lParam) => {
      const off = display.powerChange(wParam, lParam)
      if (off !== undefined) set('display', off)
    })
    // Registration immediately reports the physical display state. Hidden
    // fixtures send their own WM_POWERBROADCAST to the same window hook.
    if (!test) win.once('closed', display.subscribe())
  }
  function start() {
    timer ??= setInterval(check, 300)
    check()
  }
  function scan(displays?: Electron.Display[]) {
    if (display) return display.scan(displays?.map(({ bounds }) => rectOf(screen.dipToScreenRect(null, bounds))))
    const peers = mac
      ? BrowserWindow.getAllWindows()
          .filter((other) => other !== win && !other.isDestroyed() && other.isVisible() && !other.isMinimized())
          .map((other) => other.getNativeWindowHandle())
      : undefined
    return {
      content: win.getContentBounds(),
      scale: 1, // Cocoa and Electron both report points, including on Retina.
      remaining: macExposed(
        mac?.scan(win.getNativeWindowHandle(), peers),
        displays?.map(({ bounds }) => rectOf(bounds)) ?? [rectOf(win.getBounds())],
      ),
    }
  }
  function check() {
    if (reasons.size || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return
    const snapshot = scan(screen.getAllDisplays())
    if (!snapshot) return
    const { content, scale, remaining } = snapshot
    exposed = (box) => tileVisible(box, content, scale, remaining)
    const [width, height] = win.getContentSize()
    // Coverage alone must keep polling: another window can move without a focus event.
    notify(!exposed({ x: 0, y: 0, width, height }))
  }
  if (poll) {
    win.on('focus', check).on('blur', check).on('moved', check).on('resized', check)
    if (!reasons.size) start()
  }
  win.once('closed', () => {
    clearInterval(timer)
    powerMonitor
      .off('lock-screen', lock)
      .off('unlock-screen', unlock)
      .off('suspend', suspend)
      .off('resume', resume)
  })
  return (box: Box) => {
    if (isLinux) return true
    const snapshot = scan()
    return !!snapshot && halfCovered(box, snapshot.content, snapshot.scale, snapshot.remaining)
  }
}
