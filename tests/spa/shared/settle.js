// Reconcile an already mounted virtual list only during position restoration.
function reconcile(root, slot, probe = false) {
  if (slot.disabled) return
  const audit = window.__scrollAudit
  function record(status, key) {
    if (audit && audit.length < 256) audit.push([colsIndex(), status, key])
  }
  function colsIndex() {
    return root === document ? -1 : window.cols().indexOf(root)
  }
  function disable(reason) {
    slot.disabled = true
    slot.binding = null
    record(reason)
  }
  function detect(article) {
    const key = Object.keys(article).find((k) => k.startsWith('__reactFiber'))
    if (!key) return []
    const ancestors = new Set(),
      matches = []
    const source = (fn) => (typeof fn === 'function' ? Function.prototype.toString.call(fn) : '')
    for (let f = article[key]; f && f.stateNode !== root; f = f.return) {
      const v = f.stateNode
      if (!v || !v.isReactComponent) continue
      const fields = Object.getOwnPropertyDescriptors(v)
      const value = (k) => fields[k]?.value
      // A list must own the mounted row in this article's ancestor chain.
      const maps = Object.keys(fields).filter((k) => value(k) instanceof Map)
      if (maps.length >= 2)
        for (const k of Object.keys(fields)) {
          const fn = value(k)
          if (typeof fn !== 'function' || fn.length !== 0) continue
          const code = source(fn)
          if (code.length > 600 || !code.includes('&&')) continue
          const calls = [...code.matchAll(/this\.([\w$]+)\(([^()]*)\)/g)]
          if (
            calls.length !== 4 ||
            calls[0][2] ||
            calls[2][2] ||
            !calls[1][2] ||
            calls[3][2].split(',').length !== 2
          )
            continue
          const [viewport, anchor, measure, paint] = calls.map((m) => source(value(m[1])))
          if (!viewport.includes('getBoundingClientRect(') || !anchor || !paint.includes('this.setState('))
            continue
          const scan = measure.match(/this\.([\w$]+)\.forEach\(.*?this\.([\w$]+)\.set\(.*?\.([\w$]+)\(\)/)
          if (!scan || !maps.includes(scan[1]) || !maps.includes(scan[2]) || scan[1] === scan[2]) continue
          const cells = value(scan[1])
          const owned = [...cells.values()].some(
            (cell) =>
              ancestors.has(cell) &&
              typeof Object.getOwnPropertyDescriptor(Object.getPrototypeOf(cell), scan[3])?.value ===
                'function',
          )
          if (owned) matches.push({ article, owner: v, key: k, fn, heights: value(scan[2]) })
        }
      ancestors.add(v)
    }
    return matches
  }
  try {
    if (!slot.binding?.article.isConnected || !root.contains(slot.binding.article)) {
      const article = root.querySelector('article time')?.closest('article')
      if (!article) return
      const hits = detect(article)
      if (hits.length !== 1) return disable(hits.length ? 'ambiguous' : 'missing')
      slot.binding = hits[0]
      record('bound', slot.binding.key)
    }
    if (probe) return
    if (!slot.since) {
      slot.since = performance.now()
      return
    }
    if (
      performance.now() - slot.since < 80 ||
      (slot.steps || 0) >= 3 ||
      performance.now() - (slot.tick ?? -100) < 100
    )
      return
    const { owner, key, fn } = slot.binding
    if (Object.getOwnPropertyDescriptor(owner, key)?.value !== fn) return disable('changed')
    slot.steps = (slot.steps || 0) + 1
    slot.tick = performance.now()
    fn.call(owner)
    record('called', key)
  } catch {
    disable('exception')
  }
}
