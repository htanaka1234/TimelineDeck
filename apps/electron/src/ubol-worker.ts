import { contextBridge } from 'electron'

type SessionRule = {
  action: { type: string }
  condition: { tabIds?: number[]; initiatorDomains?: string[]; topDomains?: string[] }
}
type RuleUpdate = { addRules?: SessionRule[]; removeRuleIds?: number[] }

type ExtensionAPI = {
  declarativeNetRequest?: { updateSessionRules(update: RuleUpdate): Promise<void> }
  tabs: { TAB_ID_NONE?: number }
  runtime: { getManifest(): { short_name?: string; author?: string } }
  commands?: { onCommand: { addListener: () => void } }
}

contextBridge.executeInMainWorld({
  func: () => {
    const worker = globalThis as typeof globalThis & { browser?: ExtensionAPI; chrome: ExtensionAPI }
    const api = worker.browser ?? worker.chrome
    const manifest = api.runtime.getManifest()
    if (manifest.short_name !== 'uBO Lite' || manifest.author !== 'Raymond Hill') return
    // Electron lacks extension shortcuts. uBOL registers a listener before it starts its worker.
    api.commands ??= { onCommand: { addListener() {} } }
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
