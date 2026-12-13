// Read only the public "Account based in" row of X's About this account view.
// Profile location and "Connected via" are different fields.
import { ipcRenderer as ipc } from 'electron'
import { regionCode } from './filters'

if (
  process.isMainFrame &&
  location.origin === 'https://x.com' &&
  /^\/\w{1,15}\/about\/?$/.test(location.pathname)
) {
  const row = /^(?:Account based in|アカウントの所在地|アカウントの拠点|アカウントの所在国)\s*[:：]?\s*(.*)$/i
  const observer = new MutationObserver(read)
  let done = false
  function read() {
    if (done) return
    for (const root of document.querySelectorAll<HTMLElement>(
      '[role=dialog], main, [data-testid=primaryColumn]',
    )) {
      const lines = root.innerText
        .split(/\n+/)
        .map((text) => text.trim())
        .filter(Boolean)
      for (const [i, text] of lines.entries()) {
        const match = text.match(row)
        if (!match) continue
        const value = match[1] || lines[i + 1]
        if (!value) continue
        const region = regionCode(value)
        if (region === 'unknown') continue
        done = true
        observer.disconnect()
        ipc.send('account-region', region)
        return
      }
    }
  }
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
      read()
    },
    { once: true },
  )
}
