import { BrowserWindow, powerMonitor, screen } from 'electron'
import type { Box } from '@timelinedeck/core/model'
import { tileVisible, rectOf } from '@timelinedeck/core/geometry'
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
  const reasons = new Set<string>()
  let exposed: (box: Box) => boolean = () => true
  function set(reason: string, blocked: boolean) {
    const before = reasons.size > 0
    if (blocked) reasons.add(reason)
    else reasons.delete(reason)
    const paused = reasons.size > 0
    if (before !== paused || (!paused && reason === 'covered')) change(paused, exposed)
  }
  const lock = () => set('lock', true)
  const unlock = () => set('lock', false)
  const suspend = () => set('sleep', true)
  const resume = () => set('sleep', false)
  powerMonitor.on('suspend', suspend).on('resume', resume)
  if (!isLinux) powerMonitor.on('lock-screen', lock).on('unlock-screen', unlock)
  win.on('minimize', () => set('minimized', true))
  win.on('restore', () => {
    check()
    set('minimized', false)
  })
  win.on('hide', () => set('hidden', true))
  win.on('show', () => {
    check()
    set('hidden', false)
  })
  const mac = isMac ? nativeResources.loadMacWindow() : undefined
  // The rest of the test suite uses hidden/emulated windows. Opt in only from
  // the native test, which uses real front-to-back NSWindow geometry.
  const observe = !test || (!!mac && process.argv.includes('--test-native-visibility'))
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
  function check() {
    // Wayland cannot report global window coordinates. Views already clips each tile locally.
    if (isLinux || !observe || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return
    const displays = screen.getAllDisplays()
    const peers = mac
      ? BrowserWindow.getAllWindows()
          .filter((other) => other !== win && !other.isDestroyed() && other.isVisible() && !other.isMinimized())
          .map((other) => other.getNativeWindowHandle())
      : undefined
    const { content, scale, remaining } = display?.scan(
      displays.map(({ bounds }) => rectOf(screen.dipToScreenRect(null, bounds))),
    ) ?? {
      content: win.getContentBounds(),
      scale: 1, // Cocoa and Electron both report points, including on Retina.
      remaining: macExposed(
        mac?.scan(win.getNativeWindowHandle(), peers),
        displays.map(({ bounds }) => rectOf(bounds)),
      ),
    }
    exposed = (box) => tileVisible(box, content, scale, remaining)
    const [width, height] = win.getContentSize()
    set('covered', !exposed({ x: 0, y: 0, width, height }))
  }
  if (!isLinux) {
    win.on('focus', check).on('blur', check).on('moved', check).on('resized', check)
    check()
    const timer = setInterval(check, 300)
    win.once('closed', () => clearInterval(timer))
  }
  win.once('closed', () => {
    powerMonitor
      .off('lock-screen', lock)
      .off('unlock-screen', unlock)
      .off('suspend', suspend)
      .off('resume', resume)
  })
}
