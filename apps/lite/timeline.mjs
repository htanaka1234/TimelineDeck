import { atBase } from '@timelinedeck/core/model'
import { watchTimeline } from '@timelinedeck/guest/timeline-reader'

export function read(url, tab) {
  if (window === top && location.origin === 'https://x.com')
    watchTimeline(url, tab, (posts) => chrome.webview.postMessage(atBase(location.href, url) ? JSON.stringify(posts) : 'away'))
}
