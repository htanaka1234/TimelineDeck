export type ActiveTab = { id: number; windowId: number; url?: string; title?: string }
type Query = {
  active?: boolean
  currentWindow?: boolean
  lastFocusedWindow?: boolean
  windowId?: number
  windowType?: string
}
type Tab = { id: number }
type PopupWindow = { id: number; type: string; focused: boolean }
type WindowCallback = (win: PopupWindow | undefined) => void
type GetWindow = (
  info?: object | WindowCallback,
  callback?: WindowCallback,
) => Promise<PopupWindow | undefined> | void
type API = {
  tabs?: { query(filter: Query, callback?: (tabs: Tab[]) => void): Promise<Tab[]> | void }
  windows?: {
    WINDOW_ID_CURRENT: number
    onFocusChanged: { addListener(): void }
    getCurrent: GetWindow
    getLastFocused: GetWindow
  }
}

// Executed in the extension world. A worker can outlive many different popups.
export function installActiveTab(popup: ActiveTab | null) {
  const world = globalThis as typeof globalThis & {
    chrome?: API
    browser?: API
    popupTarget(): Promise<ActiveTab | undefined>
  }
  const target = () => (popup ? Promise.resolve(popup) : world.popupTarget())
  const getWindow: GetWindow = (info, callback) => {
    const result = target().then((tab) => tab && { id: tab.windowId, type: 'normal', focused: true })
    const done = typeof info === 'function' ? (info as WindowCallback) : callback
    if (done) return void result.then(done)
    return result
  }
  const seen = new Set<API['tabs']>()
  for (const api of [world.chrome, world.browser]) {
    if (!api?.tabs) continue
    api.windows ??= {
      WINDOW_ID_CURRENT: -2,
      onFocusChanged: { addListener() {} },
      getCurrent: getWindow,
      getLastFocused: getWindow,
    }
    if (seen.has(api.tabs)) continue
    seen.add(api.tabs)
    const query = api.tabs.query.bind(api.tabs)
    api.tabs.query = (filter, callback) => {
      if (!filter.active) return query(filter, callback)
      const result = target().then(async (current) => {
        if (!current) return (await query(filter)) ?? []
        const { active, currentWindow, lastFocusedWindow, windowId, windowType, ...other } = filter
        if (
          (windowId !== undefined && windowId !== -2 && windowId !== current.windowId) ||
          (windowType && windowType !== 'normal')
        )
          return []
        return ((await query(other)) ?? [])
          .filter((tab) => tab.id === current.id)
          .map((tab) => ({ ...tab, ...current, active: true, highlighted: true }))
      })
      if (callback) return void result.then(callback)
      return result
    }
  }
}
