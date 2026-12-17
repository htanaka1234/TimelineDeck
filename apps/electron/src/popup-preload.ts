import { contextBridge, ipcRenderer } from 'electron'

type Tab = { id: number; active: boolean; highlighted: boolean }
type Query = { active?: boolean; currentWindow?: boolean; lastFocusedWindow?: boolean }
type Tabs = { query: (query: Query, callback?: (tabs: Tab[]) => void) => Promise<Tab[]> | void }
type API = { tabs: Tabs; runtime: { openOptionsPage: () => Promise<void> } }

type ActiveTab = { id: number; url?: string; title?: string }
const current: ActiveTab = ipcRenderer.sendSync('popup-tab')
contextBridge.executeInMainWorld({
  args: [current],
  func: (current: ActiveTab) => {
    const scope = globalThis as typeof globalThis & { chrome: API; browser?: API }
    for (const api of new Set([scope.chrome, scope.browser])) {
      if (!api) continue
      const query = api.tabs.query.bind(api.tabs)
      api.tabs.query = (filter, callback) => {
        if (!filter.active) return query(filter, callback)
        const { active, currentWindow, lastFocusedWindow, ...other } = filter
        const result = Promise.resolve(query(other)).then((tabs) =>
          (tabs || [])
            .filter((tab) => tab.id === current.id)
            .map((tab) => ({ ...tab, ...current, active: true, highlighted: true })),
        )
        if (callback) {
          void result.then(callback)
          return
        }
        return result
      }
      api.runtime.openOptionsPage = async () => {
        window.dispatchEvent(new Event('deck-options'))
      }
    }
  },
})
window.addEventListener('deck-options', () => ipcRenderer.send('popup-options'))
window.addEventListener('DOMContentLoaded', () => {
  const resize = () => {
    const body = document.body
    ipcRenderer.send(
      'popup-size',
      Math.max(document.documentElement.scrollWidth, body.scrollWidth),
      Math.max(body.scrollHeight, body.getBoundingClientRect().bottom),
    )
  }
  new ResizeObserver(resize).observe(document.body)
  resize()
})
