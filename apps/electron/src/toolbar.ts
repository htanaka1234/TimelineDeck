import { ipcMain, nativeImage, type Session, type WebContents } from 'electron'
import path from 'node:path'
import type { ToolbarState } from '@timelinedeck/core/model'
import { popupTarget, webAction } from './extension-popup'

type States = Map<string, ToolbarState & { popup?: string }>
type ToolbarEvent = Electron.IpcMainEvent | Electron.IpcMainServiceWorkerEvent
type Tab = { states: States; counts: Map<string, number>; since: number; refresh(): void }
const toolbars = new WeakMap<
  Session,
  {
    defaults: States
    counting: Set<string>
    tabs: Map<number, Tab>
    receive(event: ToolbarEvent, tabId: number | undefined, field: string, value: unknown): void
  }
>()

ipcMain.on('toolbar-update', (event, tabId, field, value) => {
  toolbars.get(event.sender.session)?.receive(event, tabId, field, value)
})

export function actionPopup(session: Session, id: string, tab?: WebContents) {
  const toolbar = toolbars.get(session)
  return (tab && toolbar?.tabs.get(tab.id)?.states.get(id)?.popup) ?? toolbar?.defaults.get(id)?.popup
}

function bytes(value: unknown, size: number): value is number[] {
  return (
    Array.isArray(value) && value.length === size && value.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
  )
}

function counterFor(session: Session, counting: Set<string>) {
  if (counting.size !== 1) return
  const [id] = counting
  const blockers = session.extensions
    .getAllExtensions()
    .filter((ext) =>
      ext.manifest.permissions?.some(
        (p: string) =>
          p === 'declarativeNetRequest' ||
          p === 'declarativeNetRequestWithHostAccess' ||
          p === 'webRequestBlocking',
      ),
    )
  if (
    blockers.length === 1 &&
    blockers[0].id === id &&
    !blockers[0].manifest.permissions.includes('declarativeNetRequestFeedback')
  )
    return id
}

export function installToolbar(session: Session) {
  const defaults: States = new Map()
  const counting = new Set<string>()
  const tabs = new Map<number, Tab>()
  toolbars.set(session, { defaults, counting, tabs, receive })
  for (const type of ['frame', 'service-worker'] as const)
    session.registerPreloadScript({
      type,
      matches: ['chrome-extension://*/*'],
      filePath: path.join(__dirname, 'action-preload.cjs'),
    })

  session.extensions.on('extension-loaded', () => {
    for (const tab of tabs.values()) tab.refresh()
  })
  session.extensions.on('extension-unloaded', (_, ext) => {
    counting.delete(ext.id)
    defaults.delete(ext.id)
    for (const tab of tabs.values()) {
      tab.states.delete(ext.id)
      tab.counts.delete(ext.id)
      tab.refresh()
    }
  })
  function receive(event: ToolbarEvent, tabId: number | undefined, field: string, value: unknown) {
    const worker = event.type === 'service-worker'
    if ((worker ? event.session : event.sender.session) !== session) return
    const source = worker ? event.serviceWorker?.scriptURL : event.senderFrame?.url
    if (!source?.startsWith('chrome-extension://')) return
    const id = new URL(source).hostname
    const ext = session.extensions.getExtension(id)
    const tab = tabId === undefined ? undefined : tabs.get(tabId)
    if (!ext || (tabId !== undefined && !tab)) return
    if (
      field === 'blocked' &&
      tab &&
      typeof value === 'number' &&
      value >= tab.since &&
      ext.manifest.permissions?.includes('declarativeNetRequestFeedback')
    ) {
      tab.counts.set(id, (tab.counts.get(id) ?? 0) + 1)
      tab.refresh()
      return
    }
    const states = tab?.states ?? defaults
    const state = states.get(id) ?? {}
    if (field === 'text' && (typeof value === 'string' || value === null)) {
      if (value === null) delete state.text
      else state.text = value.slice(0, 64)
    } else if ((field === 'color' || field === 'background') && bytes(value, 4)) {
      state[field] = `rgba(${value[0]},${value[1]},${value[2]},${value[3] / 255})`
    } else if (field === 'popup' && typeof value === 'string') {
      if (!URL.canParse(value, ext.url)) return
      const url = new URL(value, ext.url)
      if (url.protocol !== 'chrome-extension:' || url.hostname !== id) return
      state.popup = value && url.href
    } else if (field === 'path' && value) {
      const icon = webAction(ext, value).icon
      if (!icon) return
      state.icon = icon
    } else if (field === 'pixels' && bytes(value, 4096)) {
      const pixels = Buffer.from(value)
      // Native bitmaps use premultiplied BGRA.
      for (let i = 0; i < pixels.length; i += 4) {
        const alpha = value[i + 3] / 255
        pixels[i] = Math.round(value[i + 2] * alpha)
        pixels[i + 1] = Math.round(value[i + 1] * alpha)
        pixels[i + 2] = Math.round(value[i] * alpha)
      }
      state.icon = nativeImage.createFromBitmap(pixels, { width: 32, height: 32 }).toDataURL()
    } else if (
      field === 'count' &&
      typeof value === 'boolean' &&
      !tab &&
      ext.manifest.permissions?.some(
        (p: string) => p === 'declarativeNetRequest' || p === 'declarativeNetRequestWithHostAccess',
      )
    ) {
      if (value) counting.add(id)
      else counting.delete(id)
    } else return
    states.set(id, state)
    if (tab) tab.refresh()
    else for (const item of tabs.values()) item.refresh()
  }
  session.serviceWorkers.on('running-status-changed', ({ versionId, runningStatus }) => {
    if (runningStatus !== 'starting' && runningStatus !== 'running') return
    const worker = session.serviceWorkers.getWorkerFromVersionID(versionId)
    if (
      worker?.scope.startsWith('chrome-extension://') &&
      !worker.ipc.listeners('toolbar-update').includes(receive)
    ) {
      worker.ipc.on('toolbar-update', receive)
      worker.ipc.handle('popup-target', () =>
        popupTarget(session, session.extensions.getExtension(new URL(worker.scriptURL).hostname)),
      )
    }
  })
}

export function trackToolbar(wc: WebContents, report: () => void) {
  const { defaults, counting, tabs } = toolbars.get(wc.session)!
  const states: States = new Map()
  let counter: string | undefined
  let count = 0
  let attached = false
  let pending: ReturnType<typeof setTimeout> | undefined
  function schedule() {
    pending ??= setTimeout(() => {
      pending = undefined
      report()
    }, 32)
  }
  const id = wc.id
  // Electron reports an empty action badge for DNR. Only attribute client blocks
  // when there is a single candidate. Never forward request URLs to extensions.
  function refresh() {
    const next = counterFor(wc.session, counting)
    if (next !== counter) {
      count = 0
      counter = next
      if (next && !wc.debugger.isAttached()) {
        try {
          wc.debugger.attach()
          attached = true
          void wc.debugger.sendCommand('Log.enable').catch(() => {})
        } catch {}
      } else if (!next && attached) wc.debugger.detach()
    }
    schedule()
  }
  wc.debugger.on('detach', () => {
    attached = false
  })
  wc.debugger.on('message', (_, method, params) => {
    if (!counter || !attached || method !== 'Log.entryAdded') return
    const entry = params.entry
    if (entry.source === 'network' && entry.text.endsWith('net::ERR_BLOCKED_BY_CLIENT')) {
      count++
      schedule()
    }
  })
  const tab = { states, refresh, since: Date.now(), counts: new Map<string, number>() }
  wc.on('did-navigate', () => {
    tab.since = Date.now()
    tab.counts.clear()
    states.clear()
    count = 0
  })
  tabs.set(id, tab)
  wc.once('destroyed', () => {
    clearTimeout(pending)
    tabs.delete(id)
  })
  refresh()
  return () => {
    const actions = Object.fromEntries(defaults)
    for (const [key, state] of states) actions[key] = { ...actions[key], ...state }
    for (const [key, n] of tab.counts)
      if (counting.has(key) && states.get(key)?.text === undefined)
        actions[key] = { ...actions[key], text: String(n) }
    if (counter && count && states.get(counter)?.text === undefined)
      actions[counter] = { ...actions[counter], text: String(count) }
    return actions
  }
}
