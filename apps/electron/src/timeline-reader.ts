import { ipcRenderer } from 'electron'
import { watchTimeline } from '@timelinedeck/guest/timeline-reader'

if (process.isMainFrame && location.origin === 'https://x.com') {
  ipcRenderer.once('read-timeline', (_, url, tab) =>
    watchTimeline(url, tab, (posts) => ipcRenderer.send('timeline-posts', posts)),
  )
}
