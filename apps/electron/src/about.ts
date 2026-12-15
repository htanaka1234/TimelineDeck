import { ipcRenderer } from 'electron'
import { watchProfile, watchRegion } from '@timelinedeck/web/about'

if (process.isMainFrame && location.origin === 'https://x.com') {
  if (/^\/\w{1,15}$/.test(location.pathname)) watchProfile((text) => ipcRenderer.send('profile-text', text))
  if (/^\/\w{1,15}\/about\/?$/.test(location.pathname))
    watchRegion((region) => ipcRenderer.send('account-region', region))
}
