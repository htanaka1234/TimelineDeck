// Bound waits for animation callbacks in a throttled, recovering renderer.
function recoveryFrames() {
  const request = window.requestAnimationFrame,
    cancel = window.cancelAnimationFrame
  const pending = new Map()
  let timer,
    active = true
  function flush() {
    timer = null
    const time = performance.now()
    for (const [id, fn] of [...pending]) {
      if (!pending.delete(id)) continue
      cancel.call(window, id)
      try {
        fn(time)
      } catch (e) {
        reportError(e)
      }
    }
  }
  function schedule(fn) {
    if (!active) return request.call(window, fn)
    const id = request.call(window, (t) => {
      if (pending.delete(id)) fn(t)
    })
    pending.set(id, fn)
    timer ??= setTimeout(flush, 48)
    return id
  }
  function stop(id) {
    pending.delete(id)
    cancel.call(window, id)
  }
  window.requestAnimationFrame = schedule
  window.cancelAnimationFrame = stop
  const limit = setTimeout(finish, 18000)
  function finish() {
    active = false
    clearTimeout(limit)
    clearTimeout(timer)
    if (window.requestAnimationFrame === schedule) window.requestAnimationFrame = request
    if (window.cancelAnimationFrame === stop) window.cancelAnimationFrame = cancel
    delete window.finishRecoveryFrames
  }
  window.finishRecoveryFrames = finish
  return true
}
