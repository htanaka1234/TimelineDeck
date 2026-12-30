// Both a native X view and the shell can own the same boundary. Measure
// against the screen because the view moves with the pointer during a drag.
export function resizeFrom(event: PointerEvent, report: (value: string) => void, axis: 'x' | 'y' = 'x') {
  if (!event.isTrusted || event.button !== 0 || !event.isPrimary) return
  const target = event.target as HTMLElement
  const { pointerId, screenX } = event
  target.setPointerCapture(pointerId)
  event.preventDefault()
  event.stopPropagation()
  const controller = new AbortController()
  const { signal } = controller
  // Height grips belong to the stationary shell. Electron forwards pointer
  // events from transparent gaps with client coordinates but no screenY.
  const delta = (e: PointerEvent) => Math.round(axis === 'y' ? e.clientY - event.clientY : e.screenX - screenX)
  function finish(value: string) {
    controller.abort()
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
    report(value)
  }
  const cancel = () => finish('cancel')
  report('start')
  target.addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerId === pointerId) report('move:' + delta(e))
    },
    { signal },
  )
  target.addEventListener(
    'pointerup',
    (e) => {
      if (e.pointerId === pointerId) finish('end:' + delta(e))
    },
    { signal },
  )
  target.addEventListener('lostpointercapture', cancel, { signal })
  target.addEventListener('pointercancel', cancel, { signal })
  window.addEventListener('blur', cancel, { signal })
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopImmediatePropagation()
        cancel()
      }
    },
    { capture: true, signal },
  )
}

// Keep the hit area on the left edge of the right-hand page so it never
// covers the left-hand page's vertical scrollbar or introduces a gutter.
let grip: HTMLElement | undefined
export function showResizeGrip(visible: boolean, report: (value: string) => void) {
  if (!visible) return grip?.remove()
  if (!document.body || grip?.isConnected) return
  grip = document.createElement('div')
  grip.className = 'deck-resize-grip'
  grip.setAttribute('aria-hidden', 'true')
  grip.addEventListener('pointerdown', (e) => resizeFrom(e, report))
  document.body.append(grip)
}
