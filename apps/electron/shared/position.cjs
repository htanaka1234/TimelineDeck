// A missing post can only be inferred inside a time range we actually loaded.
// Snowflake IDs in the same millisecond need not follow publication order.
exports.passedListPost = (path, key, ids) => {
  if (!/^\/i\/lists\/\d+$/.test(path) || !ids.length) return false
  const time = (entry) => (/^tweet-\d{16,20}$/.test(entry) ? BigInt(entry.slice(6)) >> 22n : null)
  const target = time(key)
  if (target === null) return false
  let last = null
  let newer = 0,
    older = 0
  for (const id of ids) {
    const stamp = time(id)
    if (stamp === null || stamp === target || (last !== null && stamp > last)) return false
    if (stamp > target) newer++
    else older++
    last = stamp
  }
  // Don't treat an isolated old post at the end as a page crossing.
  return newer >= 2 && older >= 2
}

// Ranked feeds can move posts between pages. Require the saved context on
// both sides to have closed up in order, with no replacement in the gap.
exports.closedGap = (pos, ids) => {
  const key = pos.items?.[0]?.key
  const around = pos.around
  if (!key || !around || around.length !== 4 || ids.includes(key)) return false
  const start = ids.indexOf(around[0])
  return start >= 0 && around.every((id, i) => ids.indexOf(id) === start + i && ids.lastIndexOf(id) === start + i)
}

function measure(root) {
  if (window.__mixed?.measure) return window.__mixed.measure(root)
  return [...root.querySelectorAll('article')].flatMap((a) => {
    const id = a
      .querySelector('a[href*="/status/"] time')
      ?.closest('a')
      ?.pathname.match(/\/status\/(\d+)/)?.[1]
    const { top, bottom } = a.getBoundingClientRect()
    return id && bottom > top ? [{ id, top, bottom }] : []
  })
}
function snapshot(root, measure, index) {
  const scroll = root.scrollTop
  if (scroll < 2) return { scroll }
  const rect = root === document.scrollingElement ? { top: 0, bottom: innerHeight } : root.getBoundingClientRect()
  const line = (rect.top + rect.bottom) / 2
  const distance = (a) => Math.max(0, a.top - line, line - a.bottom)
  const items = measure(root)
    .filter((a) => a.bottom > rect.top - 800 && a.top < rect.bottom + 800)
    .sort((a, b) => distance(a) - distance(b))
  if (!items.length) return null
  const key = items[0].key
  if (index !== undefined && key && window.__mixed?.ids) {
    const ids = window.__mixed.ids(index)
    const at = ids.indexOf(key)
    if (at >= 2 && at + 2 < ids.length && at === ids.lastIndexOf(key))
      return { scroll, items, around: [ids[at - 2], ids[at - 1], ids[at + 1], ids[at + 2]] }
  }
  return { scroll, items }
}
exports.track = async (wc, run, count) => {
  const saved = Array(count).fill(null)
  let busy = false,
    active = true
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const data = await run(
        wc,
        'cols().length===' + count + '&&cols().map((c,i)=>(' + snapshot + ')(c,' + measure + ',i))',
      )
      if (active && data)
        data.forEach((s, i) => {
          if (s) saved[i] = s
        })
    } catch {
    } finally {
      busy = false
    }
  }, 100)
  return () => {
    active = false
    clearInterval(timer)
    return saved
  }
}
exports.single = '(' + snapshot + ')(document.scrollingElement,' + measure + ')'
