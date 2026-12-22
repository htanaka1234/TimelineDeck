// Describe the visible controls for the next launch, and hand over input that
// arrived before this document was ready.
const controls = 'button, input, select, a[href], [role="button"], [role="menuitem"], .drawer-edge'

function nameOf(el) {
  const owner = el.closest('[data-column], [data-key], [id]:not(#root)')
  const label = el.getAttribute('aria-label') || el.title || el.textContent.trim()
  return [owner?.dataset.column || owner?.dataset.key || owner?.id || '', el.tagName, el.className, label].join('|')
}

const at = (x, y) => document.elementFromPoint(x, y)?.closest(controls)

export const liteStart = {
  // Two frames after React's first render the page has something to show.
  painted() {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => chrome.webview.postMessage('{"v":1,"kind":"event","name":"painted"}')),
    )
  },
  regions() {
    // Capture only the arrangement a new window starts with.
    if (
      !document.querySelector('.app') ||
      document.querySelector('.modal, .modal-back, .quick-results, [role="dialog"], [role="menu"], .toast') ||
      document.querySelector('.surface')?.scrollLeft
    )
      return null
    const rows = []
    for (const el of document.querySelectorAll(controls)) {
      if (el.disabled || el.closest('[inert]')) continue
      const r = el.getBoundingClientRect()
      if (!r.width || !r.height || at(r.x + r.width / 2, r.y + r.height / 2) !== el) continue
      const scale = devicePixelRatio
      const x = Math.round(r.x * scale)
      const y = Math.round(r.y * scale)
      rows.push({
        id: nameOf(el),
        x,
        y,
        width: Math.round(r.right * scale) - x,
        height: Math.round(r.bottom * scale) - y,
      })
    }
    return rows
  },
  // Act only when the same control is still under the same point.
  async replay({ wheel, clicks }) {
    if (wheel) document.querySelector('.surface')?.scrollBy({ left: wheel })
    for (const { id, x, y } of clicks) {
      const el = at(x / devicePixelRatio, y / devicePixelRatio)
      if (!el || nameOf(el) !== id) continue
      if (el instanceof HTMLInputElement) el.focus()
      else el.click()
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    }
  },
}
