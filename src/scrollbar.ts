// Shared by the deck, demo feeds and the isolated X page. Never reserve a scrollbar gutter.
export function overlayScrollbar(
  scroller: HTMLElement,
  horizontal = false,
  onVisibility?: (visible: boolean) => void,
) {
  const page = scroller === document.scrollingElement
  const parent = page ? document.body : scroller.parentElement!
  const track = document.createElement('div')
  const thumb = document.createElement('div')
  track.className = horizontal ? 'deck-scroll-x' : 'deck-scroll-y'
  track.setAttribute('aria-hidden', 'true')
  track.style.cssText =
    'touch-action:none;user-select:none;position:' +
    (page ? 'fixed' : 'absolute') +
    (horizontal
      ? ';left:0;right:0;bottom:0;height:var(--scroll-hit);grid-area:2/2;z-index:12'
      : ';top:0;bottom:0;right:0;width:10px;z-index:' + (page ? '9999' : '1'))
  thumb.style.cssText =
    'position:absolute;border-radius:6px;background:rgba(128,144,160,.58);' +
    (horizontal ? 'height:6px;top:2px' : 'width:5px;left:2px')
  track.hidden = true
  track.append(thumb)
  parent.append(track)
  let timer = 0
  let grip = 0
  let pointer: number | null = null
  let over = false
  function hide() {
    release()
    over = false
    clearTimeout(timer)
    if (!track.hidden) {
      track.hidden = true
      onVisibility?.(false)
    }
  }
  function hideLater() {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (pointer === null && !over) hide()
    }, 1000)
  }
  function metrics() {
    const size = horizontal ? scroller.clientWidth : scroller.clientHeight
    const full = horizontal ? scroller.scrollWidth : scroller.scrollHeight
    const length = full ? Math.max(28, (size * size) / full) : 0
    return { length, travel: size - length, range: full - size }
  }
  function show() {
    const { length, travel, range } = metrics()
    if (range <= 0 || travel <= 0) return hide()
    const offset = horizontal ? scroller.scrollLeft : scroller.scrollTop
    thumb.style[horizontal ? 'width' : 'height'] = length + 'px'
    thumb.style[horizontal ? 'left' : 'top'] = (offset * travel) / range + 'px'
    if (track.hidden) {
      track.hidden = false
      onVisibility?.(true)
    }
    hideLater()
  }
  const position = (e: PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return horizontal ? e.clientX - r.left : e.clientY - r.top
  }
  function release() {
    if (pointer === null) return
    if (track.hasPointerCapture(pointer)) track.releasePointerCapture(pointer)
    pointer = null
    hideLater()
  }
  function leave() {
    if (pointer !== null && !track.hasPointerCapture(pointer)) release()
    if (!over) return
    over = false
    hideLater()
  }
  function finish(e: PointerEvent) {
    if (pointer === e.pointerId) release()
  }
  function drag(e: PointerEvent) {
    if (pointer !== e.pointerId) return
    if (!(e.buttons & 1)) return release()
    const { travel, range } = metrics()
    if (travel > 0 && range > 0) {
      scroller[horizontal ? 'scrollLeft' : 'scrollTop'] = ((position(e, track) - grip) * range) / travel
      show()
    }
  }
  track.onpointerdown = (e) => {
    if (e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    pointer = e.pointerId
    track.setPointerCapture(pointer)
    // Use the full thickness of the track as the hit area for the thin thumb.
    const offset = position(e, thumb)
    const { length } = metrics()
    grip = offset >= 0 && offset <= length ? offset : length / 2
    drag(e)
  }
  track.onpointermove = drag
  track.onpointerup = track.onpointercancel = track.onlostpointercapture = finish
  track.onpointerenter = () => {
    over = true
  }
  track.onpointerleave = leave
  // A focus change between Chromium surfaces need not end pointer capture.
  window.addEventListener('blur', leave)
  // The track sits beside the scroller, so wheel events here never reach the deck.
  if (horizontal)
    track.onwheel = (e) => {
      if (e.ctrlKey) return
      e.preventDefault()
      scroller.scrollLeft += e.deltaX || e.deltaY
      show()
    }
  const nearEdge = (e: PointerEvent) => {
    if (e.buttons || e.pointerType === 'touch') return
    if (horizontal && e.target instanceof Element && e.target.closest('.deck-head-down')) return
    const edge = page
      ? innerWidth
      : horizontal
        ? scroller.getBoundingClientRect().bottom
        : scroller.getBoundingClientRect().right
    if (edge - (horizontal ? e.clientY : e.clientX) <= (horizontal ? 18 : 12)) show()
  }
  const source = page ? document : scroller
  let restored: number | undefined
  function onScroll() {
    // A queued scroll event can arrive after the original frame is back on screen.
    if (restored !== scroller.scrollTop) show()
    restored = undefined
  }
  source.addEventListener('scroll', onScroll, { passive: true })
  scroller.addEventListener('pointermove', nearEdge, { passive: true })
  function refresh() {
    if (!track.hidden) show()
  }
  const observer = new ResizeObserver(refresh)
  observer.observe(scroller)
  return {
    show,
    resetAfterRestore() {
      hide()
      restored = scroller.scrollTop
    },
    refresh,
    leave,
    get dragging() {
      return pointer !== null && track.hasPointerCapture(pointer)
    },
    dispose() {
      window.removeEventListener('blur', leave)
      clearTimeout(timer)
      observer.disconnect()
      source.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('pointermove', nearEdge)
      track.remove()
    },
  }
}
