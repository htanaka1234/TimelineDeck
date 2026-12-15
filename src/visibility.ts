import type { BrowserWindow } from 'electron'
import type { Box } from './model'
import path from 'node:path'

// Keep independent causes: restoring the window cannot undo a screen lock or a sleeping display.
export function watchVisibility(
  win: BrowserWindow,
  change: (paused: boolean, exposed: (box: Box) => boolean) => void,
  test: boolean,
) {
  const { app, powerMonitor, screen }: typeof import('electron') = require('electron')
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
  powerMonitor.on('lock-screen', lock).on('unlock-screen', unlock).on('suspend', suspend).on('resume', resume)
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
  if (!test) {
    set('hidden', !win.isVisible())
    set('minimized', win.isMinimized())
    set('lock', powerMonitor.getSystemIdleState(1) === 'locked')
  }
  const windows =
    process.platform === 'win32' ? watchDisplay(win, app.isPackaged, (off) => set('display', off)) : null
  function check() {
    if (test || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return
    const displays = screen.getAllDisplays()
    const { content, scale, remaining } = windows?.scan(
      displays.map(({ bounds }) => rectOf(screen.dipToScreenRect(null, bounds))),
    ) ?? { content: win.getContentBounds(), scale: 1, remaining: displays.map(({ bounds }) => rectOf(bounds)) }
    exposed = (box) => tileVisible(box, content, scale, remaining)
    const [width, height] = win.getContentSize()
    set('covered', !exposed({ x: 0, y: 0, width, height }))
  }
  win.on('focus', check).on('blur', check).on('moved', check).on('resized', check)
  check()
  const timer = setInterval(check, 300)
  win.once('closed', () => {
    clearInterval(timer)
    powerMonitor
      .off('lock-screen', lock)
      .off('unlock-screen', unlock)
      .off('suspend', suspend)
      .off('resume', resume)
  })
}

type Rect = { left: number; top: number; right: number; bottom: number }

const rectOf = ({ x, y, width, height }: Box) => ({ left: x, top: y, right: x + width, bottom: y + height })

// Round shared tile edges together. DWM reports physical pixels, even when
// a deck spans monitors with different scales or a negative screen origin.
export function tileVisible(box: Box, content: { x: number; y: number }, scale: number, exposed: Rect[]) {
  const left = content.x + Math.round(box.x * scale)
  const top = content.y + Math.round(box.y * scale)
  const right = content.x + Math.round((box.x + box.width) * scale)
  const bottom = content.y + Math.round((box.y + box.height) * scale)
  return exposed.some(
    (r) => Math.max(left, r.left) < Math.min(right, r.right) && Math.max(top, r.top) < Math.min(bottom, r.bottom),
  )
}

export type DisplayArea = { id: number; workArea: Box }

// Electron's screen and window coordinates already use device-independent pixels.
// Preserve the offset on a moved monitor and the relative position if its usable
// space has changed (for example, changing DPI or moving the taskbar).
export function moveBetweenDisplays(box: Box, from: Box, to: Box): Box {
  function offset(value: number, oldSpace: number, newSpace: number) {
    if (value < 0 || value > oldSpace) return value // deliberately spanning two screens
    return oldSpace > 0 ? Math.round((value / oldSpace) * Math.max(0, newSpace)) : 0
  }
  return {
    ...box,
    x: to.x + offset(box.x - from.x, from.width - box.width, to.width - box.width),
    y: to.y + offset(box.y - from.y, from.height - box.height, to.height - box.height),
  }
}

export function restoreWindow(box: Box, saved: DisplayArea | undefined, displays: DisplayArea[]) {
  const areas = displays.map((d) => d.workArea)
  const from = saved?.workArea
  const to = displays.find((d) => d.id === saved?.id)?.workArea
  if (
    !from ||
    !to ||
    ![from.x, from.y, from.width, from.height].every(Number.isSafeInteger) ||
    from.width <= 0 ||
    from.height <= 0
  )
    return fitWindow(box, areas)
  const moved = moveBetweenDisplays(box, from, to)
  // A larger monitor elsewhere must not steal a deck from its original display.
  const spanning = subtractRect(rectOf(box), rectOf(from)).length > 0
  return fitWindow(moved, spanning ? areas : [to])
}

// Preserve intentional spans across monitors. Otherwise prefer moving the
// window intact, then minimize the lost area and the distance moved.
export function fitWindow(saved: Box, areas: Box[]): Box {
  const fits = (box: Box) => {
    let uncovered = [rectOf(box)]
    for (const area of areas) uncovered = uncovered.flatMap((part) => subtractRect(part, rectOf(area)))
    return !uncovered.length
  }
  if (!areas.length || fits(saved)) return saved
  const candidates = areas.map((area) => {
    const width = Math.min(saved.width, area.width)
    const height = Math.min(saved.height, area.height)
    const x = Math.max(area.x, Math.min(saved.x, area.x + area.width - width))
    const y = Math.max(area.y, Math.min(saved.y, area.y + area.height - height))
    return { x, y, width, height }
  })
  // A taskbar or resolution change can push a wide, two-monitor window
  // slightly out of bounds. Try sliding it along display edges first.
  if (areas.length > 1) {
    const xs = new Set([saved.x, ...areas.flatMap((a) => [a.x, a.x + a.width - saved.width])])
    const ys = new Set([saved.y, ...areas.flatMap((a) => [a.y, a.y + a.height - saved.height])])
    for (const x of xs)
      for (const y of ys) {
        const moved = { ...saved, x, y }
        if (fits(moved)) candidates.push(moved)
      }
  }
  const distance = (b: Box) => Math.hypot(b.x - saved.x, b.y - saved.y)
  return candidates.sort((a, b) => b.width * b.height - a.width * a.height || distance(a) - distance(b))[0]
}

// Only visible bounds matter. A partially visible deck must keep updating even without focus.
export function subtractRect(a: Rect, b: Rect): Rect[] {
  const left = Math.max(a.left, b.left),
    right = Math.min(a.right, b.right)
  const top = Math.max(a.top, b.top),
    bottom = Math.min(a.bottom, b.bottom)
  if (right <= left || bottom <= top) return [a]
  const parts = []
  if (top > a.top) parts.push({ ...a, bottom: top })
  if (bottom < a.bottom) parts.push({ ...a, top: bottom })
  if (left > a.left) parts.push({ left: a.left, top, right: left, bottom })
  if (right < a.right) parts.push({ left: right, top, right: a.right, bottom })
  return parts
}

// GUID_SESSION_DISPLAY_STATUS in Windows GUID byte order.
const guid = Buffer.from('0ec2842b23addf4d93db05ffbd7efca5', 'hex')
type Koffi = typeof import('koffi')
export function displayOff(koffi: Koffi, ptr: bigint) {
  if (!ptr) return
  const bytes = Buffer.from(koffi.decode(ptr, 'uint8_t', 20))
  if (!bytes.subarray(0, 16).equals(guid) || bytes.readUInt32LE(16) !== 4) return
  const state = koffi.decode(ptr, 20, 'uint32_t')
  if (state === 0 || state === 1 || state === 2) return state === 0 // off, on, dimmed
}

export function loadKoffi(packaged: boolean): Koffi {
  return packaged ? require(path.join(process.resourcesPath, 'koffi.node')) : require('koffi')
}

function watchDisplay(win: BrowserWindow, packaged: boolean, display: (off: boolean) => void) {
  const koffi = loadKoffi(packaged)
  const user = koffi.load('user32.dll')
  const dwm = koffi.load('dwmapi.dll')
  const register = user.func(
    'void *RegisterPowerSettingNotification(void *hwnd, const void *setting, uint32_t flags)',
  )
  const unregister = user.func('int UnregisterPowerSettingNotification(void *handle)')
  const hwnd = win.getNativeWindowHandle().readBigUInt64LE()
  const wmPowerBroadcast = 0x218
  win.hookWindowMessage(wmPowerBroadcast, (wParam, lParam) => {
    if (wParam.readUInt32LE() !== 0x8013) return // PBT_POWERSETTINGCHANGE
    const off = displayOff(koffi, lParam.readBigUInt64LE())
    if (off !== undefined) display(off)
  })
  const handle = register(hwnd, guid, 0)
  if (!handle) console.warn('Display power notification registration failed')
  win.once('closed', () => {
    if (handle) unregister(handle)
  })

  const previous = user.func('void *GetWindow(void *hwnd, uint32_t cmd)')
  const visible = user.func('int IsWindowVisible(void *hwnd)')
  const iconic = user.func('int IsIconic(void *hwnd)')
  const style = user.func('int GetWindowLongW(void *hwnd, int index)')
  const attribute = dwm.func('int DwmGetWindowAttribute(void *hwnd, uint32_t key, void *data, uint32_t size)')
  const buffer = Buffer.alloc(16)
  const cloaked = (h: bigint) => attribute(h, 14, buffer, 4) === 0 && buffer.readUInt32LE() !== 0
  const rect = (h: bigint) =>
    attribute(h, 9, buffer, 16) === 0
      ? {
          left: buffer.readInt32LE(),
          top: buffer.readInt32LE(4),
          right: buffer.readInt32LE(8),
          bottom: buffer.readInt32LE(12),
        }
      : null
  const clientToScreen = user.func('int ClientToScreen(void *hwnd, void *point)')
  const dpi = user.func('uint32_t GetDpiForWindow(void *hwnd)')
  function scan(displays: Rect[]) {
    buffer.fill(0)
    if (!clientToScreen(hwnd, buffer)) return
    const content = { x: buffer.readInt32LE(), y: buffer.readInt32LE(4) }
    const scale = (dpi(hwnd) || 96) / 96
    if (cloaked(hwnd)) return { content, scale, remaining: [] }
    const own = rect(hwnd)
    if (!own) return { content, scale, remaining: displays }
    let remaining = displays
      .map((d) => ({
        left: Math.max(own.left, d.left),
        top: Math.max(own.top, d.top),
        right: Math.min(own.right, d.right),
        bottom: Math.min(own.bottom, d.bottom),
      }))
      .filter((r) => r.right > r.left && r.bottom > r.top)
    const seen = new Set<bigint>()
    for (let h = previous(hwnd, 3); h && !seen.has(h); h = previous(h, 3)) {
      seen.add(h)
      // Ignore transparent, layered, minimized and other virtual desktop windows.
      if (!visible(h) || iconic(h) || style(h, -20) & 0x80020 || cloaked(h)) continue
      const b = rect(h)
      if (b) remaining = remaining.flatMap((a) => subtractRect(a, b))
      if (!remaining.length) break
    }
    return { content, scale, remaining }
  }
  return { scan }
}
