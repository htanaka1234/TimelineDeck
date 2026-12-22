import { connectGuest } from '@timelinedeck/core/wire-guest'
import { startGuest } from '@timelinedeck/guest/guest'
import { port } from './port.mjs'
import { observeTimeline } from '@timelinedeck/guest/observe'

if (window === top && ['https://x.com', 'https://twitter.com'].includes(location.origin)) {
  connectGuest(port, { url: location.href, mainFrame: true }).then(({ host, close, reportRate }) => {
    if (window.liteMediaProbe === true) window.liteMediaProbe = host.saveMedia
    if (reportRate) window.addEventListener('pagehide', observeTimeline(reportRate), { once: true })
    const numbers = (down) => port.send(JSON.stringify({ v: 1, kind: 'event', name: 'numbers', payload: down }))
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Control' && !e.repeat) numbers(true)
    })
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Control') numbers(false)
    })
    window.addEventListener('blur', () => numbers(false))
    window.addEventListener('pagehide', close)
    startGuest(host, { layoutCheckMs: 200, sharedRenderer: true })
  })
}
