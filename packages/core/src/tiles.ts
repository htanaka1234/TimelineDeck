import type { Tile } from './model.ts'

export type TileHeight = { unit: '%' | 'px'; value: number }
export type Drop = { target: string; side: 'above' | 'below' | 'before' | 'after' }
export const minimumHeight = 96
export const maximumHeight = 16384

export function validHeight(h?: TileHeight) {
  return (
    h === undefined ||
    (!!h &&
      Number.isFinite(h.value) &&
      (h.unit === '%'
        ? h.value > 0 && h.value <= 100
        : h.unit === 'px' && Number.isInteger(h.value) && h.value >= minimumHeight && h.value <= maximumHeight))
  )
}

// Keep the persisted array in reading order. Old decks have no stack keys.
export function stacks(tiles: Tile[]) {
  const groups: Tile[][] = []
  for (const tile of tiles) {
    const last = groups.at(-1)
    if (tile.stack && last && last[0].stack === tile.stack) last.push(tile)
    else groups.push([tile])
  }
  return groups
}

export function validStacks(tiles: Tile[]) {
  const seen = new Set<string>()
  return stacks(tiles).every((group) => {
    const { stack, width } = group[0]
    if (stack !== undefined) {
      if (stack !== group[0].id || seen.has(stack)) return false
      seen.add(stack)
    }
    return group.every((t) => t.width === width && validHeight(t.height))
  })
}

export const fixed = (t: Tile) => t.height?.unit === 'px'
const weight = (t: Tile) => t.height?.value ?? 100
const percent = (value: number): TileHeight => ({ unit: '%', value: Math.min(100, value) })

// Reserve fixed pixels first. Normalizing only the remaining tiles preserves
// their relative heights after a removal or a pin/unpin.
function normalize(group: Tile[], equal = false): Tile[] {
  const fluid = group.filter((t) => !fixed(t))
  const sum = fluid.reduce((n, t) => n + weight(t), 0)
  return group.map((tile) => ({
    ...tile,
    stack: group.length > 1 ? group[0].id : undefined,
    height: fixed(tile)
      ? tile.height
      : fluid.length === 1
        ? undefined
        : percent(equal ? 100 / fluid.length : (100 * weight(tile)) / sum),
  }))
}

export function removeTiles(tiles: Tile[], remove: (t: Tile) => boolean) {
  return stacks(tiles).flatMap((group) =>
    group.some(remove) ? normalize(group.filter((t) => !remove(t))) : group,
  )
}

// Other tiles may have changed since the tile was closed, so only their order
// and, in an otherwise unchanged stack, their heights come from `before`.
export function restoreTile(tiles: Tile[], before: Tile[], id: string): Tile[] {
  const group = stacks(before).find((g) => g.some((t) => t.id === id))
  const tile = group?.find((t) => t.id === id)
  if (!group || !tile || tiles.some((t) => t.id === id)) return tiles
  const old = new Map(group.map((t) => [t.id, t]))
  const groups = stacks(tiles)
  const home = groups.find((g) => g.some((t) => old.has(t.id)))
  if (home) {
    const above = group.slice(0, group.indexOf(tile)).findLast((t) => home.some((h) => h.id === t.id))
    const index = above ? home.findIndex((t) => t.id === above.id) + 1 : home.findIndex((t) => old.has(t.id))
    const next = home.toSpliced(index, 0, { ...tile, width: home[0].width })
    const same = next.length === group.length && next.every((t) => old.has(t.id))
    const stack = normalize(same ? next.map((t) => ({ ...t, height: old.get(t.id)!.height })) : next)
    return groups.flatMap((g) => (g === home ? stack : g))
  }
  const earlier = before.slice(0, before.indexOf(group[0])).findLast((b) => tiles.some((t) => t.id === b.id))
  const at = earlier ? groups.findIndex((g) => g.some((t) => t.id === earlier.id)) + 1 : 0
  return groups.toSpliced(at, 0, normalize([tile])).flat()
}

export function equalize(tiles: Tile[]) {
  return stacks(tiles).flatMap((group) => normalize(group, true))
}

export function placeTile(tiles: Tile[], id: string, { target, side }: Drop): Tile[] {
  const groups = stacks(tiles)
  const source = groups.find((g) => g.some((t) => t.id === id))
  const dest = groups.find((g) => g.some((t) => t.id === target))
  const vertical = side === 'above' || side === 'below'
  if (!source || !dest || (target === id && vertical)) return tiles
  const width = dest[0].width
  const [tile] = source.splice(
    source.findIndex((t) => t.id === id),
    1,
  )
  if (vertical) {
    const index = dest.findIndex((t) => t.id === target) + Number(side === 'below')
    // A new fluid tile gets one equal share. Keep the ratio between existing siblings.
    const height =
      source !== dest && !fixed(tile)
        ? percent(100 / Math.max(1, dest.filter((t) => !fixed(t)).length))
        : tile.height
    dest.splice(index, 0, { ...tile, width, height })
  } else {
    groups.splice(groups.indexOf(dest) + Number(side === 'after'), 0, [tile])
  }
  return groups.flatMap((g) => (g === source || g === dest || g[0] === tile ? normalize(g) : g))
}

export function editTile(tiles: Tile[], id: string, patch: Partial<Tile>): Tile[] {
  return stacks(tiles).flatMap((group) => {
    if (!group.some((t) => t.id === id)) return group
    const changed = group.map((t) =>
      t.id === id
        ? { ...t, ...patch, id, stack: t.stack }
        : patch.width === undefined
          ? t
          : { ...t, width: patch.width },
    )
    if (!patch.height) return changed
    if (!validHeight(patch.height)) throw Error('Invalid tile height')
    if (patch.height.unit === 'px') return normalize(changed)
    const rest = changed.filter((t) => t.id !== id && !fixed(t))
    if (!rest.length) return normalize(changed)
    const available = 100 - patch.height.value
    if (available <= 0) throw Error('No room for adjoining tiles')
    const sum = rest.reduce((n, t) => n + weight(t), 0)
    return changed.map((t) =>
      t.id === id || fixed(t) ? t : { ...t, height: percent((available * weight(t)) / sum) },
    )
  })
}

export function matchPair(tiles: Tile[], lower: string) {
  const i = tiles.findIndex((t) => t.id === lower)
  const a = tiles[i - 1],
    b = tiles[i]
  if (!a || !b.stack || a.stack !== b.stack || fixed(a) || fixed(b)) return tiles
  const height = percent((weight(a) + weight(b)) / 2)
  return tiles.toSpliced(i - 1, 2, { ...a, height }, { ...b, height })
}

// Capture the measured sizes at pointer-down. Only the two adjacent tiles
// change in pixels, including when one of them has a locked height.
export function dragPair(group: Tile[], pixels: number[], index: number, delta: number): Tile[] {
  const heights = pixels.slice()
  const upper = index - 1
  const minDelta = Math.max(minimumHeight - heights[upper], heights[index] - maximumHeight)
  const maxDelta = Math.min(heights[index] - minimumHeight, maximumHeight - heights[upper])
  const change = Math.max(minDelta, Math.min(maxDelta, delta))
  heights[upper] += change
  heights[index] -= change
  const fluid = heights.reduce((sum, h, i) => (fixed(group[i]) ? sum : sum + h), 0)
  return group.map((t, i) => ({
    ...t,
    height: fixed(t) ? { unit: 'px', value: Math.round(heights[i]) } : percent((100 * heights[i]) / fluid),
  }))
}
