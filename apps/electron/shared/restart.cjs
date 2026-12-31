// Restore each scroll container against its own reading anchor.
async function alignColumns(saved, before, reconcile) {
  const delay = (ms) => new Promise((r) => setTimeout(r, ms))
  const started = performance.now()
  const trace = (window.alignTrace = [])
  const seeded = window.seedStats?.[1] > 0 || !!window.__mixed?.measure
  const tolerance = seeded ? 0.5 : 1
  while (cols().length !== saved.length || (!window.__mixed && window.currentRoute !== paths[0])) {
    if (performance.now() - started > 10000) throw Error('missing columns')
    await delay(20)
  }
  const columns = cols()
  const states = columns.map((c, i) => ({ c, i, pos: saved[i], stable: 0, stop: false }))
  function toTop(s, reason) {
    s.pos = null
    s.reason = reason
    s.link = s.binding = null
    s.stable = 0
    s.c.scrollTop = 0
  }
  function topVisible(c) {
    const r = c.querySelector('article time')?.closest('article')?.getBoundingClientRect()
    const v = c.getBoundingClientRect()
    return c.scrollTop === 0 && r?.bottom > v.top && r.top < v.bottom
  }
  const controller = new AbortController()
  const { signal } = controller
  function linkFor(s) {
    if (s.pos.items[0].key && window.__mixed?.find) return window.__mixed.find(s.c, s.pos.items[0].key)
    const suffix = '/status/' + s.pos.items[0].id
    if (before || !s.link?.isConnected || !s.link.pathname.endsWith(suffix)) {
      s.link = s.c.querySelector('article a[href$="' + suffix + '"] time')?.closest('a')
    }
    return s.link?.closest('article')
  }
  // A virtual list can replace its short initial slice after three successful
  // samples. Catch that commit before paint, without polling all columns.
  function guard(s) {
    if (s.stop || !s.pos?.items?.length) return
    const { c } = s
    let watched
    const correct = () => {
      if (s.stop || signal.aborted) return
      const a = linkFor(s)
      if (!a) return
      if (watched !== a) {
        if (watched) resize.unobserve(watched)
        watched = a
        resize.observe(a)
      }
      const r = a.getBoundingClientRect()
      if (!r.height) return
      const delta = r.top - s.pos.items[0].top
      if (Math.abs(delta) > tolerance) c.scrollTop += delta
    }
    const resize = new ResizeObserver(correct)
    const mutations = new MutationObserver(correct)
    mutations.observe(c, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['style', 'class'],
    })
    c.addEventListener('load', correct, { capture: true, signal })
    signal.addEventListener(
      'abort',
      () => {
        mutations.disconnect()
        resize.disconnect()
      },
      { once: true },
    )
    correct()
  }
  for (const s of states) {
    for (const type of ['wheel', 'pointerdown', 'touchstart', 'keydown']) {
      s.c.addEventListener(
        type,
        () => {
          s.stop = true
        },
        { capture: true, passive: true, signal: controller.signal },
      )
    }
  }
  // Estimate the new offset from the live virtual list, including newly
  // inserted posts. DOM correction remains authoritative.
  function project(s, target) {
    try {
      const { owner, heights } = s.binding
      const { list, assumedItemHeight } = owner.props
      const i = list.findIndex((item) => item.id === (target.key ?? 'tweet-' + (target.entry ?? target.id)))
      if (i < 0) return
      let total = s.c.getBoundingClientRect().top - target.top
      for (const item of list.slice(0, i)) {
        const height =
          heights.get(item.id) ??
          (typeof assumedItemHeight === 'function' ? assumedItemHeight(item.data?.type ?? '') : assumedItemHeight)
        if (!Number.isFinite(height) || height < 0) return
        total += height
      }
      if (total > 0) return total
    } catch {}
  }
  const adjust = (initial = false) => {
    const changes = []
    for (const s of states) {
      const { c, pos } = s
      if (s.stop) continue
      if (!pos?.items?.length) {
        if (c.scrollTop !== 0) changes.push([c, 0])
        s.stable = topVisible(c) ? s.stable + 1 : 0
        continue
      }
      if (initial && reconcile && !s.binding && !s.disabled) reconcile(c, s, true)
      const target = pos.items[0]
      const rect = linkFor(s)?.getBoundingClientRect()
      const sample = [
        Math.round(c.scrollTop),
        Math.round(c.scrollHeight),
        rect ? Math.round(rect.top - target.top) : null,
        c.querySelectorAll('article').length,
      ]
      if (s.last !== String(sample) && trace.length < 160) {
        trace.push([Math.round(performance.now() - started), states.indexOf(s), ...sample])
        s.last = String(sample)
      }
      if (rect?.height) {
        const view = c.getBoundingClientRect()
        const delta = rect.top - target.top
        // Initial anchor rows can appear before the virtual scroll extent exists.
        if (seeded && pos.scroll > c.clientHeight && c.scrollTop <= 1 && performance.now() - started < 700) {
          s.stable = 0
          continue
        }
        if (
          (Math.abs(delta) <= tolerance || (Math.abs(delta) <= 1 && performance.now() - started > 1700)) &&
          rect.bottom > view.top &&
          rect.top < view.bottom
        ) {
          s.stable++
          continue
        }
        s.stable = 0
        changes.push([c, c.scrollTop + delta])
      } else {
        s.stable = 0
        if (initial && window.missingPost && (!s.checked || performance.now() - s.checked >= 150)) {
          s.checked = performance.now()
          const result = window.missingPost(s.i, pos)
          if (result === 'neighbors' || result === 'time') {
            toTop(s, result)
            continue
          }
        }
        const max = c.scrollHeight - c.clientHeight
        if (initial && !s.projected && s.binding) {
          const y = project(s, target)
          if (y != null && max > 0) {
            changes.push([c, Math.min(max, y)])
            s.clipped = y > max
            s.projected = performance.now()
            continue
          }
        }
        // A delayed frame must not replace a valid projection with the old
        // document's scrollTop. Re-project once if the list was initially short.
        if (s.projected && performance.now() - s.projected < 3000) {
          if (s.binding && c.scrollTop < max - 1 && s.clipped) {
            const y = project(s, target)
            if (y != null) changes.push([c, Math.min(max, y)])
            s.clipped = y > max
          }
          if (initial && reconcile && performance.now() - s.projected > 700 && (s.steps || 0) < 1) reconcile(c, s)
          continue
        }
        if (
          (before || max >= pos.scroll || performance.now() - started > 500) &&
          c.scrollTop < Math.min(max, pos.scroll) - 1
        )
          changes.push([c, Math.min(max, pos.scroll)])
        else if (initial && reconcile && c.scrollTop > 0 && (s.steps || 0) < 2) reconcile(c, s)
      }
    }
    for (const [c, y] of changes) c.scrollTop = y
    return states.every((s) => s.stop || s.stable >= 3)
  }
  try {
    let resetAt = 0
    while (true) {
      if (adjust(true)) break
      if (!resetAt && performance.now() - started >= 10000) {
        if (!representatives()) throw Error('representative unavailable')
        for (const s of states) if (!s.stop && s.pos?.items && s.stable === 0) toTop(s, 'timeout')
        resetAt = performance.now()
      }
      if (resetAt && performance.now() - resetAt >= 2500) {
        for (const s of states) if (!s.stop && s.stable === 0) toTop(s, 'timeout')
        break
      }
      await delay(35)
    }
    if (!representatives()) throw Error('representative unavailable')
    window.columnRecovery = states.map((s) => s.pos?.missing ?? s.reason ?? (s.stop ? 'input' : 'restored'))
    states.forEach(guard)
    window.confirmReadingPosition = () => adjust()
    const follow = setInterval(adjust, 80)
    setTimeout(() => {
      clearInterval(follow)
      controller.abort()
      delete window.confirmReadingPosition
    }, 8000)
    return states.map((s) => s.pos?.items?.[0]?.id)
  } catch (e) {
    controller.abort()
    throw e
  }
}
module.exports = async (wc, run, saved) => {
  const fn = require('fs').readFileSync(__dirname + '/settle.js', 'utf8')
  return run(wc, '(' + alignColumns + ')(' + JSON.stringify(saved) + ',' + false + ',(' + fn + '))')
}
module.exports.alignColumns = alignColumns
