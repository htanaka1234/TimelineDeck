import { contextBridge } from 'electron'

type SessionRule = {
  action: { type: string }
  condition: { tabIds?: number[]; initiatorDomains?: string[]; topDomains?: string[] }
}
type RuleUpdate = { addRules?: SessionRule[]; removeRuleIds?: number[] }

type EventRegistration = { addListener(): void }
type ExtensionAPI = {
  declarativeNetRequest?: { updateSessionRules(update: RuleUpdate): Promise<void> }
  tabs: { TAB_ID_NONE?: number; query(filter: object): Promise<{ id: number; url?: string }[]> }
  runtime: { getManifest(): { short_name?: string; author?: string; permissions?: string[] } }
  extension?: { isAllowedFileSchemeAccess?: (callback?: (allowed: boolean) => void) => Promise<boolean> | void }
  webNavigation?: {
    getAllFrames(details: { tabId: number }): Promise<{ frameId: number; parentFrameId: number; url: string }[]>
    onCommitted: EventRegistration
    onHistoryStateUpdated: EventRegistration
    onReferenceFragmentUpdated: EventRegistration
    onErrorOccurred: EventRegistration
  }
  commands?: { onCommand: EventRegistration }
}

contextBridge.executeInMainWorld({
  func: () => {
    const worker = globalThis as typeof globalThis & { browser?: ExtensionAPI; chrome: ExtensionAPI }
    const api = worker.browser ?? worker.chrome
    const manifest = api.runtime.getManifest()
    // Electron does not support navigation listeners. Allow startup registration only.
    const unavailable = { addListener() {} }
    for (const scope of [worker.chrome, worker.browser]) {
      if (!scope) continue
      if (scope.extension) {
        scope.extension.isAllowedFileSchemeAccess ??= (callback) => {
          const result = Promise.resolve(false)
          if (callback) return void result.then(callback)
          return result
        }
      }
      if (manifest.permissions?.includes('webNavigation')) {
        scope.webNavigation ??= {
          // Only report the top frame when Electron already exposes its URL to this extension.
          async getAllFrames({ tabId }) {
            const tab = (await scope.tabs.query({})).find((item) => item.id === tabId)
            return tab?.url ? [{ frameId: 0, parentFrameId: -1, url: tab.url }] : []
          },
          onCommitted: unavailable,
          onHistoryStateUpdated: unavailable,
          onReferenceFragmentUpdated: unavailable,
          onErrorOccurred: unavailable,
        }
      }
    }
    if (manifest.short_name !== 'uBO Lite' || manifest.author !== 'Raymond Hill') return
    // Electron lacks extension shortcuts. uBOL registers a listener before it starts its worker.
    api.commands ??= { onCommand: unavailable }
    api.tabs.TAB_ID_NONE ??= -1
    const dnr = api.declarativeNetRequest
    if (!dnr?.updateSessionRules) return
    const update = dnr.updateSessionRules.bind(dnr)
    // Electron does not propagate allowAllRequests from a WebContentsView to its subresources.
    dnr.updateSessionRules = (change) => {
      if (!change.addRules) return update(change)
      const addRules = change.addRules.map((rule) => {
        const { tabIds, initiatorDomains, ...condition } = rule.condition
        if (
          rule.action.type !== 'allow' ||
          tabIds?.length !== 1 ||
          tabIds[0] !== -1 ||
          !initiatorDomains?.length ||
          condition.topDomains
        )
          return rule
        return { ...rule, condition: { ...condition, topDomains: initiatorDomains } }
      })
      return update({ ...change, addRules })
    }
  },
})
