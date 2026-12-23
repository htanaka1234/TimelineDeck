import { ipcRenderer } from 'electron'
import './web-input'
import { subscribe } from './subscribe'
import { startGuest } from '@timelinedeck/guest/guest'

if (process.isMainFrame && ['https://x.com', 'https://twitter.com'].includes(location.origin)) {
  startGuest({
    on: subscribe,
    send: (type, value) => ipcRenderer.send('guest', type, value),
    saveMedia: (media) => ipcRenderer.invoke('save-media', media.format, 'url' in media ? media.url : media.bytes),
  })
}
