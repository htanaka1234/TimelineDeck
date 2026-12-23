import type { Box } from './model.ts'

export type Rect = { left: number; top: number; right: number; bottom: number }

export const rectOf = ({ x, y, width, height }: Box) => ({ left: x, top: y, right: x + width, bottom: y + height })

// Round shared tile edges together. DWM reports physical pixels, even when
// a deck spans monitors with different scales or a negative screen origin.
function screenTile(box: Box, content: { x: number; y: number }, scale: number) {
  const left = content.x + Math.round(box.x * scale)
  const top = content.y + Math.round(box.y * scale)
  const right = content.x + Math.round((box.x + box.width) * scale)
  const bottom = content.y + Math.round((box.y + box.height) * scale)
  return { left, top, right, bottom }
}

export function tileVisible(box: Box, content: { x: number; y: number }, scale: number, exposed: Rect[]) {
  const { left, top, right, bottom } = screenTile(box, content, scale)
  return exposed.some(
    (r) => Math.max(left, r.left) < Math.min(right, r.right) && Math.max(top, r.top) < Math.min(bottom, r.bottom),
  )
}

export function halfCovered(box: Box, content: { x: number; y: number }, scale: number, exposed: Rect[]) {
  const { left, top, right, bottom } = screenTile(box, content, scale)
  const area = (right - left) * (bottom - top)
  let visible = 0
  for (const r of exposed) {
    const width = Math.min(right, r.right) - Math.max(left, r.left)
    const height = Math.min(bottom, r.bottom) - Math.max(top, r.top)
    if (width > 0 && height > 0) visible += width * height
    if (visible * 2 > area) return false
  }
  return area > 0
}

export type DisplayArea = { id: number; workArea: Box }

// Screen and window coordinates use device-independent pixels.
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

export const minimumDeckHeight = 320

export type Position = Box & { maximized: boolean; display?: DisplayArea }

function validPosition(saved?: Position): saved is Position {
  return (
    !!saved &&
    [saved.x, saved.y, saved.width, saved.height].every(Number.isSafeInteger) &&
    saved.width > 0 &&
    saved.height > 0
  )
}

export function windowPlacement(minimum: number, primary: Box, displays: DisplayArea[], saved?: Position) {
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
      { x, y, width: Math.max(minimum, width), height: Math.max(minimumDeckHeight, height) },
      saved.display,
      displays,
    )
    maximized = saved.maximized === true
  }
  return { bounds, maximized }
}

export function switchPlacement(current: Position, minimum: number, area: Box, saved?: Position) {
  // Switching in place is not startup recovery. Refitting a live window
  // to the work area can move it and accidentally turn it into a maximized one.
  const target = validPosition(saved) ? saved : current
  const width = Math.min(Math.max(minimum, target.width), Math.max(current.width, area.width))
  const height = Math.min(Math.max(minimumDeckHeight, target.height), Math.max(current.height, area.height))
  return { bounds: { x: current.x, y: current.y, width, height }, maximized: target.maximized === true }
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

export function panelBounds(kind: string, bounds: Box, work: Box, count: number) {
  if (!Object.hasOwn(sizes, kind)) throw Error('Invalid panel')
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
  const height = Math.min(area.height, Math.max(minimumDeckHeight, Math.round(area.height * 0.85)))
  return {
    x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2),
    width,
    height,
  }
}
