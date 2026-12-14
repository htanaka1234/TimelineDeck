import { ipcRenderer as ipc } from 'electron'
import { regionCode } from './filters'

// A narrow column may get no native hover card. Return just the requested
// author's visible bio and counts. Do not copy HTML or data from their posts.
if (process.isMainFrame && location.origin === 'https://x.com' && /^\/\w{1,15}$/.test(location.pathname)) {
  const handle = location.pathname.slice(1).toLowerCase()
  const observer = new MutationObserver(readProfile)
  function readProfile() {
    const main = document.querySelector('[data-testid=primaryColumn],main')
    if (!main) return
    const read = (selector: string) =>
      main.querySelector<HTMLElement>(selector)?.innerText.replace(/\s+/g, ' ').trim() ?? ''
    const following = read('a[href="/' + handle + '/following" i]')
    const followers = read('a[href="/' + handle + '/verified_followers" i],a[href="/' + handle + '/followers" i]')
    if (!following || !followers) return
    observer.disconnect()
    ipc.send(
      'profile-text',
      [read('[data-testid=UserDescription]'), following + ' · ' + followers]
        .filter(Boolean)
        .join('\n')
        .slice(0, 600),
    )
  }
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
      readProfile()
    },
    { once: true },
  )
}

// The "Account based in" row is distinct from profile location and "Connected via".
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
