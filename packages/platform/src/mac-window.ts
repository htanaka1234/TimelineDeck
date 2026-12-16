import { subtractRect, type Rect } from '@timelinedeck/core/geometry'

export type MacWindow = {
  // The window's frame first, then opaque foreground rectangles in Quartz points.
  scan: (handle: Buffer, peers?: Buffer[]) => [number, number, number, number][] | undefined
  primaryButtonDown: () => boolean
}

export function macExposed(snapshot: ReturnType<MacWindow['scan']>, displays: Rect[]) {
  if (!snapshot?.length) return displays
  const [[left, top, right, bottom], ...covered] = snapshot
  let remaining = displays
    .map((d) => ({
      left: Math.max(left, d.left),
      top: Math.max(top, d.top),
      right: Math.min(right, d.right),
      bottom: Math.min(bottom, d.bottom),
    }))
    .filter((r) => r.right > r.left && r.bottom > r.top)
  for (const [left, top, right, bottom] of covered) {
    remaining = remaining.flatMap((r) => subtractRect(r, { left, top, right, bottom }))
    if (!remaining.length) break
  }
  return remaining
}

export function workAreaFit(adjust: () => void, primaryButtonDown?: () => boolean) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let held = false
  function check() {
    if (primaryButtonDown?.()) {
      held = true
      timer = setTimeout(check, 40)
    } else if (held) {
      // Allow AppKit to commit its final geometry after the release.
      held = false
      timer = setTimeout(check, 100)
    } else adjust()
  }
  return {
    schedule() {
      clearTimeout(timer)
      // Windows can commit a snap after WM_EXITSIZEMOVE. On macOS move/moved
      // is not an end event; a stationary but pressed pointer still defers.
      timer = setTimeout(check, 100)
    },
    stop() {
      clearTimeout(timer)
    },
  }
}
