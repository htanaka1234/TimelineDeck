import { subtractRect, type Rect } from '@timelinedeck/core/geometry'
import type { NativeLibraries, Koffi } from './native.ts'

// GUID_SESSION_DISPLAY_STATUS in Windows GUID byte order.
const guid = Buffer.from('0ec2842b23addf4d93db05ffbd7efca5', 'hex')
export function displayOff(koffi: Koffi, ptr: bigint) {
  if (!ptr) return
  const bytes = Buffer.from(koffi.decode(ptr, 'uint8_t', 20))
  if (!bytes.subarray(0, 16).equals(guid) || bytes.readUInt32LE(16) !== 4) return
  const state = koffi.decode(ptr, 20, 'uint32_t')
  if (state === 0 || state === 1 || state === 2) return state === 0 // off, on, dimmed
}

export function watchDisplay(hwnd: bigint, resources: NativeLibraries) {
  const koffi = resources.loadKoffi()
  const user = koffi.load('user32.dll')
  const dwm = koffi.load('dwmapi.dll')
  const register = user.func(
    'void *RegisterPowerSettingNotification(void *hwnd, const void *setting, uint32_t flags)',
  )
  const unregister = user.func('int UnregisterPowerSettingNotification(void *handle)')
  function subscribe() {
    const handle = register(hwnd, guid, 0)
    if (!handle) console.warn('Display power notification registration failed')
    return () => {
      if (handle) unregister(handle)
    }
  }
  function powerChange(wParam: Buffer, lParam: Buffer) {
    if (wParam.readUInt32LE() !== 0x8013) return // PBT_POWERSETTINGCHANGE
    return displayOff(koffi, lParam.readBigUInt64LE())
  }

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
  function scan(displays?: Rect[]) {
    buffer.fill(0)
    if (!clientToScreen(hwnd, buffer)) return
    const content = { x: buffer.readInt32LE(), y: buffer.readInt32LE(4) }
    const scale = (dpi(hwnd) || 96) / 96
    if (cloaked(hwnd)) return { content, scale, remaining: [] }
    const own = rect(hwnd)
    if (!own) return displays && { content, scale, remaining: displays }
    let remaining = (displays ?? [own])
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
  return { scan, subscribe, powerChange, message: 0x218 }
}
