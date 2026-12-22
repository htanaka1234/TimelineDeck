import { watchProfile, watchRegion } from '@timelinedeck/guest/about'
import { renew } from '@timelinedeck/guest/snooze'

if (window === top && location.origin === 'https://x.com') {
  const report = (value) => chrome.webview.postMessage(JSON.stringify(value))
  if (location.pathname === '/home' && Array.isArray(window.liteTopics)) {
    const topics = window.liteTopics
    delete window.liteTopics
    window.addEventListener('DOMContentLoaded', () => {
      if (location.href === 'https://x.com/home') renew(topics).then(report, () => report(false))
    })
  } else if (/^\/\w{1,15}\/about$/.test(location.pathname)) watchRegion(report)
  else if (/^\/\w{1,15}$/.test(location.pathname)) {
    const action = window.liteAction
    delete window.liteAction
    let attempted = false
    const act = watchProfile((card) => {
      if (action && card.action === action) {
        if (!attempted) {
          attempted = true
          act(action)
        }
        return
      }
      if (!attempted || card.action) report(card)
    })
  }
}
