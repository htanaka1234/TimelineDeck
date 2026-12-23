import { ipcRenderer } from 'electron'
import './web-input'
import { subscribe } from './subscribe'
import { startGuest } from '@timelinedeck/guest/guest'
import { timelinePosts } from '@timelinedeck/guest/timeline-filter'
import type { GuestConfig } from '@timelinedeck/core/layout'
import { atBase } from '@timelinedeck/core/model'

function watchTimeline(url: string) {
  let previous = ''
  let timer: number | undefined
  function publish() {
    timer = undefined
    const posts = atBase(location.href, url) ? timelinePosts() : []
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
    attributeFilter: ['aria-label', 'data-testid', 'lang', 'href', 'alt', 'datetime', 'role'],
  })
  publish()
  return () => {
    observer.disconnect()
    window.clearTimeout(timer)
  }
}

if (process.isMainFrame && ['https://x.com', 'https://twitter.com'].includes(location.origin)) {
  startGuest({
    on: subscribe,
    send: (type, value) => ipcRenderer.send('guest', type, value),
    saveMedia: (media) => ipcRenderer.invoke('save-media', media.format, 'url' in media ? media.url : media.bytes),
  })
  let source: GuestConfig | undefined
  let stop: (() => void) | undefined
  subscribe('config', (config: GuestConfig) => {
    if (
      source &&
      source.sharedTimeline === config.sharedTimeline &&
      source.url === config.url &&
      source.staging === config.staging
    )
      return
    stop?.()
    source = config.sharedTimeline ? config : undefined
    stop = source && watchTimeline(source.url)
  })
}
