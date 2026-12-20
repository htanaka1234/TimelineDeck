import { ipcRenderer as ipc } from 'electron'
import type { Topic } from '@timelinedeck/core/model'
import { renew } from '@timelinedeck/guest/snooze'

if (process.isMainFrame && location.origin === 'https://x.com' && location.pathname === '/home') {
  ipc.once('snooze', async (_, topics: Topic[]) => {
    const result = await renew(topics).catch(() => false)
    ipc.send('snoozed', !!result, result === 'changed')
  })
}
