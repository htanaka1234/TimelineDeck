import { once } from 'node:events'
import type { WebContents } from 'electron'

export const linguistId = 'gbefmodhlophhakmoecijeppjblibmie'

export type Translation = { translated: boolean; toggle(): void }

// Linguist 7.1 uses these messages between its popup and the tab's content script.
let request = 0
export async function translationFor(tab: WebContents): Promise<Translation | undefined> {
  const url = tab.getURL()
  const { serviceWorkers } = tab.session
  const current = () => !tab.isDestroyed() && tab.getURL() === url
  // An unavailable extension must not block the normal browser menu.
  const signal = AbortSignal.timeout(500)
  try {
    const worker = await Promise.race([
      serviceWorkers.startWorkerForScope(`chrome-extension://${linguistId}/`),
      once(signal, 'abort').then(() => undefined),
    ])
    if (!worker || !current() || signal.aborted) return
    const reply = 'linguist-state-' + ++request
    worker.send('linguist', tab.id, { action: 'getPageTranslateState' }, reply)
    const [, translated] = await once(worker.ipc, reply, { signal })
    if (typeof translated !== 'boolean') return
    return {
      translated,
      toggle() {
        if (!current() || worker.isDestroyed()) return
        worker.send(
          'linguist',
          tab.id,
          translated
            ? { action: 'disableTranslatePage' }
            : { action: 'enableTranslatePage', data: { from: 'auto', to: 'ja' } },
        )
      },
    }
  } catch {
    return
  }
}
