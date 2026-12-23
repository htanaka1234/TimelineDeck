const toolbarActions = new Map([
  ['advanced', '.searchbox button:not(.quick-submit)'],
  ['focus', '.searchbox input[type="search"]'],
  ['compose', 'button.write'],
  ['submit', '.quick-submit'],
  ['login', '.window-group .login'],
  ['pin', '.window-group > button[aria-pressed]'],
])

export const liteStart = {
  // Two frames after React's first render the page has something to show.
  painted() {
    requestAnimationFrame(() =>
      requestAnimationFrame(() => chrome.webview.postMessage('{"v":1,"kind":"event","name":"painted"}')),
    )
  },
  async replay({ wheel, clicks }) {
    if (wheel) document.querySelector('.surface')?.scrollBy({ left: wheel })
    for (const id of clicks) {
      const selector = toolbarActions.get(id)
      if (!selector) continue
      const el = document.querySelector('.app .topbar ' + selector)
      if (!el || el.disabled || el.closest('[inert]')) continue
      const r = el.getBoundingClientRect()
      if (!el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))) continue
      if (el instanceof HTMLInputElement) el.focus()
      else el.click()
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    }
  },
}
