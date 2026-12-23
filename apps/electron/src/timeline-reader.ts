import { ipcRenderer } from 'electron'
import { atBase, type Display } from '@timelinedeck/core/model'
import { homeTab } from '@timelinedeck/guest/home-tabs'
import { timelinePosts } from '@timelinedeck/guest/timeline-filter'

function watch(url: string, tab: Display['homeTab']) {
  let previous = ''
  let timer: number | undefined
  function publish() {
    timer = undefined
    const selected = !tab || homeTab(tab)?.getAttribute('aria-selected') === 'true'
    const posts = selected && atBase(location.href, url) ? timelinePosts() : []
    const snapshot = JSON.stringify(posts)
    if (snapshot === previous) return
    previous = snapshot
    ipcRenderer.send('timeline-posts', posts)
  }
  const observer = new MutationObserver(() => {
    if (timer === undefined) timer = window.setTimeout(publish, 120)
  })
  observer.observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
    attributeFilter: ['aria-label', 'aria-selected', 'data-testid', 'lang', 'href', 'alt', 'datetime', 'role'],
  })
  publish()
}

if (process.isMainFrame && location.origin === 'https://x.com') {
  ipcRenderer.once('read-timeline', (_, url, tab) => watch(url, tab))
}
