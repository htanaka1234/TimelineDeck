import { ipcRenderer } from 'electron'
import { watchProfile, watchRegion } from '@timelinedeck/guest/about'
import { subscribe } from './subscribe'

if (process.isMainFrame && location.origin === 'https://x.com') {
  if (/^\/\w{1,15}$/.test(location.pathname)) {
    const act = watchProfile((preview) => ipcRenderer.send('profile-preview', preview))
    subscribe('profile-action', act)
  }
  if (/^\/\w{1,15}\/about\/?$/.test(location.pathname))
    watchRegion((region) => ipcRenderer.send('account-region', region))
}
