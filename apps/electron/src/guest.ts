import { ipcRenderer } from 'electron'
import './web-input'
import { subscribe } from './subscribe'
import { startGuest } from '@timelinedeck/guest/guest'

if (process.isMainFrame && ['https://x.com', 'https://twitter.com'].includes(location.origin)) {
  startGuest({
    on: subscribe,
    send: (type, value) => ipcRenderer.send('guest', type, value),
    saveMedia: (format, data) => ipcRenderer.invoke('save-media', format, data),
  })
}
