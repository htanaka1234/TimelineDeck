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
function snapshot(root, measure) {
  const scroll = root.scrollTop
  if (scroll < 2) return { scroll }
  const line = innerHeight / 2
  const distance = (a) => Math.max(0, a.top - line, line - a.bottom)
  const items = measure(root)
    .filter((a) => a.bottom > -800 && a.top < innerHeight + 800)
    .sort((a, b) => distance(a) - distance(b))
  return items.length ? { scroll, items } : null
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
        'cols().length===' + count + '&&cols().map(c=>(' + snapshot + ')(c,' + measure + '))',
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
