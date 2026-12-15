import type { Box } from '@timelinedeck/core/model'
import type { NativeLibraries } from './native.ts'

// Keep the native subclass loaded until all of our HWNDs have been destroyed.
function loadWindowHelpers(resources: NativeLibraries) {
  const dll = resources.loadKoffi().load(resources.window)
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

export function windowHelpers(resources: NativeLibraries) {
  return (native ??= loadWindowHelpers(resources))
}

export function windowMetrics(hwnd: bigint, resources: NativeLibraries) {
  const user = resources.loadKoffi().load('user32.dll')
  const isZoomed = user.func('int IsZoomed(void *hwnd)')
  const getWindowRect = user.func('int GetWindowRect(void *hwnd, _Out_ int32_t *rect)')
  const rect = Buffer.alloc(16)
  return {
    doubleClickTime: user.func('uint32_t GetDoubleClickTime()')() as number,
    zoomed: () => !!isZoomed(hwnd),
    size() {
      if (!getWindowRect(hwnd, rect)) return
      return {
        width: rect.readInt32LE(8) - rect.readInt32LE(0),
        height: rect.readInt32LE(12) - rect.readInt32LE(4),
      }
    },
    move(size: { width: number; height: number } | undefined, place: () => void) {
      const helpers = windowHelpers(resources)
      helpers.beginMove(hwnd, size?.width ?? 0, size?.height ?? 0)
      try {
        place()
      } finally {
        helpers.endMove(hwnd)
      }
    },
  }
}

export function captionInput(hwnd: bigint, resources: NativeLibraries) {
  const koffi = resources.loadKoffi()
  const user = koffi.load('user32.dll')
  const point = koffi.struct({ x: 'int32_t', y: 'int32_t' })
  const keyState = user.func('int16_t GetAsyncKeyState(int key)')
  const windowAt = user.func('WindowFromPoint', 'void *', [point])
  const ancestor = user.func('void *GetAncestor(void *hwnd, uint32_t flags)')
  return {
    enterSizeMove: 0x0231,
    exitSizeMove: 0x0232,
    controlDown: () => !!(keyState(0x11) & 0x8000),
    contains(point: { x: number; y: number }) {
      const target = windowAt(point)
      return target && ancestor(target, 2) === hwnd
    },
  }
}

// On Windows a transparent, frameless window can fill the work area
// without being natively zoomed. Allow for DPI rounding and auto-hide gaps.
export function fillsArea(bounds: Box, area: Box) {
  return (
    Math.abs(bounds.x - area.x) <= 2 &&
    Math.abs(bounds.y - area.y) <= 2 &&
    Math.abs(bounds.width - area.width) <= 2 &&
    Math.abs(bounds.height - area.height) <= 2
  )
}

export function normalBounds(bounds: Box, area: Box, minimum: number) {
  if (!fillsArea(bounds, area)) return bounds
  // Old placement files may contain only the maximized rectangle.
  const width = Math.min(area.width, Math.max(minimum, Math.round(area.width * 0.85)))
  const height = Math.min(area.height, Math.max(560, Math.round(area.height * 0.85)))
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  }
}
