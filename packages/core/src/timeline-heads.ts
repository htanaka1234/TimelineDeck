// A tile keeps its live first row and up to three saved starts.
// Only row identifiers and document coordinates cross a native page swap.
export type Head = { id: string; y: number }

export function updateHeads(previous: Head[], rows: Head[], atTop: boolean, growth: number, tileHeight: number) {
  if (!rows.length) return previous
  const first = rows[0]
  const changed = atTop && first.id !== previous[0]?.id
  // Virtualized rows outside the mounted range move with the nearest known
  // anchor. A whole new viewport may leave only the change in document height.
  let shift = changed ? Math.max(0, growth) : 0
  const next = previous.map((mark) => {
    const row = rows.find((item) => item.id === mark.id)
    if (row) {
      shift = row.y - mark.y
      return row
    }
    return { id: mark.id, y: mark.y + shift }
  })
  if (!changed) return next
  // Compare the outgoing start with the last *saved* start, after both
  // have moved. Small batches accumulate against the same older anchor.
  const [outgoing, ...older] = next
  const saved = older.filter((mark) => mark.id !== first.id)
  if (outgoing && (!saved.length || saved[0].y - outgoing.y >= tileHeight)) saved.unshift(outgoing)
  return [first, ...saved.slice(0, 3)]
}

export function nearbyHeads(heads: Head[], y: number, max: number) {
  let up = y > 1 ? 0 : undefined
  let down: number | undefined
  // The live start is always zero, even with a composer above the first post.
  for (let i = 1; i < heads.length; i++) {
    const at = Math.min(heads[i].y, max)
    if (at < 0) continue
    if (at < y - 1 && (up === undefined || at > up)) up = at
    if (at > y + 1 && (down === undefined || at < down)) down = at
  }
  return { up, down }
}

// The native first-click check and the DOM buttons share CSS-pixel geometry.
export function headButton(up: boolean, zoom = 1) {
  // Keep the upper button inside the first 32px of the author row. Both
  // centers move down by 3px without extending into the bottom scrollbar.
  return { size: 24, inset: up ? 8 : Math.max(16 / zoom, 14) }
}

// Leave a clear approach to the button from the edge of the column. This
// padding suppresses hover reveals only. It never makes the button clickable.
export function nearHeadButton(x: number, width: number, zoom = 1) {
  return Math.abs(x - width / 2) <= (headButton(true).size * zoom) / 2 + 10
}
