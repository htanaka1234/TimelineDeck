// Shared by the deck, demo feeds and the isolated X page. Never reserve a scrollbar gutter.
export function overlayScrollbar(scroller: HTMLElement, horizontal = false) {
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
      ? ';left:0;right:0;bottom:0;height:10px;grid-area:2/2;z-index:12'
      : ';top:0;bottom:0;right:0;width:10px;z-index:' + (page ? '9999' : '1'))
  thumb.style.cssText =
    'position:absolute;border-radius:6px;background:rgba(128,144,160,.58);' +
    (horizontal ? 'height:5px;top:2px' : 'width:5px;left:2px')
  track.hidden = true
  track.append(thumb)
  parent.append(track)
  let timer = 0
  let grip = 0
  function hide() {
    if (track.matches(':hover') || track.hasPointerCapture(pointer)) return
    track.hidden = true
    if (horizontal) parent.removeAttribute('data-scroll-x')
  }
  function metrics() {
    const size = horizontal ? scroller.clientWidth : scroller.clientHeight
    const full = horizontal ? scroller.scrollWidth : scroller.scrollHeight
    const length = Math.max(28, (size * size) / full)
    return { length, travel: size - length, range: full - size }
  }
  function show() {
    const { length, travel, range } = metrics()
    if (range <= 0 || travel <= 0) return hide()
    const offset = horizontal ? scroller.scrollLeft : scroller.scrollTop
    thumb.style[horizontal ? 'width' : 'height'] = length + 'px'
    thumb.style[horizontal ? 'left' : 'top'] = (offset * travel) / range + 'px'
    track.hidden = false
    if (horizontal) parent.setAttribute('data-scroll-x', '')
    clearTimeout(timer)
    timer = window.setTimeout(hide, 1000)
  }
  const position = (e: PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect()
    return horizontal ? e.clientX - r.left : e.clientY - r.top
  }
  let pointer = -1
  function drag(e: PointerEvent) {
    if (!track.hasPointerCapture(e.pointerId)) return
    const { travel, range } = metrics()
    if (travel > 0)
      scroller[horizontal ? 'scrollLeft' : 'scrollTop'] = ((position(e, track) - grip) * range) / travel
  }
  track.onpointerdown = (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    pointer = e.pointerId
    track.setPointerCapture(pointer)
    grip = e.target === thumb ? position(e, thumb) : metrics().length / 2
    drag(e)
  }
  track.onpointermove = drag
  track.onlostpointercapture = track.onpointerleave = show
  const nearEdge = (e: PointerEvent) => {
    if (e.buttons || e.pointerType === 'touch') return
    const edge = page
      ? innerWidth
      : horizontal
        ? scroller.getBoundingClientRect().bottom
        : scroller.getBoundingClientRect().right
    if (edge - (horizontal ? e.clientY : e.clientX) <= 12) show()
  }
  const source = page ? document : scroller
  source.addEventListener('scroll', show, { passive: true })
  scroller.addEventListener('pointermove', nearEdge, { passive: true })
  const observer = new ResizeObserver(() => {
    if (!track.hidden) show()
  })
  observer.observe(scroller)
  return {
    show,
    dispose() {
      clearTimeout(timer)
      observer.disconnect()
      source.removeEventListener('scroll', show)
      scroller.removeEventListener('pointermove', nearEdge)
      if (horizontal) parent.removeAttribute('data-scroll-x')
      track.remove()
    },
  }
}
