import { contextBridge, ipcRenderer } from 'electron'

import { installActiveTab } from '@timelinedeck/core/active-tab'
import { linguistId } from './linguist'

type SendToTab = (id: number, message: object) => Promise<{ isTranslated: boolean } | undefined>
type LinguistWorker = {
  chrome: { runtime: { id: string }; tabs: { sendMessage: SendToTab } }
  connectLinguist(send: SendToTab): void
}

type Details = {
  tabId?: number
  text?: string | null
  color?: string | number[]
  path?: string | Record<string, string>
  popup?: string
  imageData?: ImageData | Record<string, ImageData>
  displayActionCountAsBadgeText?: boolean
}
type Methods = Record<string, (details: Details, ...args: unknown[]) => unknown>
type Rule = { id: number; action: { type: string } }
type Feedback = {
  onRuleMatchedDebug?: {
    addListener(fn: (e: { request: { tabId: number }; rule: { rulesetId: string; ruleId: number } }) => void): void
  }
  getDynamicRules(): Promise<Rule[]>
  getSessionRules(): Promise<Rule[]>
}
type API = {
  action?: Methods
  browserAction?: Methods
  declarativeNetRequest?: Methods & Feedback
  runtime: {
    getURL(path: string): string
    getManifest(): { declarative_net_request?: { rule_resources: { id: string; path: string }[] } }
  }
}

if (typeof location === 'undefined' || location.protocol === 'chrome-extension:') {
  if (typeof document === 'undefined') {
    if (
      contextBridge.executeInMainWorld({
        func: () => (globalThis as unknown as LinguistWorker).chrome?.runtime?.id,
      }) === linguistId
    ) {
      contextBridge.exposeInMainWorld('connectLinguist', (send: SendToTab) => {
        ipcRenderer.on('linguist', async (_, id, message, reply) => {
          const state = await send(id, message).catch(() => undefined)
          if (reply) ipcRenderer.send(reply, state?.isTranslated)
        })
      })
      contextBridge.executeInMainWorld({
        func: () => {
          const world = globalThis as unknown as LinguistWorker
          world.connectLinguist((id: number, message: object) => world.chrome.tabs.sendMessage(id, message))
        },
      })
    }
    contextBridge.exposeInMainWorld('popupTarget', () => ipcRenderer.invoke('popup-target'))
    contextBridge.executeInMainWorld({ func: installActiveTab, args: [null] })
  }
  contextBridge.exposeInMainWorld('sendToolbarUpdate', (tab: number | undefined, field: string, value: unknown) =>
    ipcRenderer.send('toolbar-update', tab, field, value),
  )
  contextBridge.executeInMainWorld({
    func: () => {
      const world = globalThis as typeof globalThis & {
        chrome?: API
        browser?: API
        sendToolbarUpdate(tab: number | undefined, field: string, value: unknown): void
      }
      const seen = new Set<Methods>()
      const api = world.chrome
      const dnr = api?.declarativeNetRequest
      if (typeof document === 'undefined' && api && dnr?.onRuleMatchedDebug) {
        const resources = api.runtime.getManifest().declarative_net_request?.rule_resources ?? []
        const blocks = new Map<string, Promise<Set<number>>>()
        // The event identifies the winning rule, including non-blocking actions.
        // Keep request details in the worker and cache only immutable rule IDs.
        async function isBlock(set: string, id: number) {
          if (set === '_dynamic' || set === '_session') {
            const rules = await (set === '_dynamic' ? dnr!.getDynamicRules() : dnr!.getSessionRules())
            return rules.find((r) => r.id === id)?.action.type === 'block'
          }
          const file = resources.find((r) => r.id === set)
          if (!file) return false
          if (!blocks.has(set)) {
            blocks.set(
              set,
              fetch(api!.runtime.getURL(file.path))
                .then((r) => r.json())
                .then((rules: Rule[]) => new Set(rules.filter((r) => r.action.type === 'block').map((r) => r.id))),
            )
          }
          return (await blocks.get(set)!).has(id)
        }
        dnr.onRuleMatchedDebug.addListener(({ request, rule }) => {
          const { tabId } = request
          const timeStamp = Date.now()
          if (tabId < 0) return
          void isBlock(rule.rulesetId, rule.ruleId)
            .then((block) => {
              if (block) world.sendToolbarUpdate(tabId, 'blocked', timeStamp)
            })
            .catch(() => blocks.delete(rule.rulesetId))
        })
      }
      function observe(target: Methods | undefined, names: string[]) {
        if (!target || seen.has(target)) return
        seen.add(target)
        for (const name of names) {
          const original = target[name]
          if (!original) continue
          target[name] = function (details, ...args) {
            const result = original.call(target, details, ...args)
            try {
              const { tabId, imageData, path, color } = details
              const send = (field: string, value: unknown) => world.sendToolbarUpdate(tabId, field, value)
              if (name === 'setExtensionActionOptions') {
                if (typeof details.displayActionCountAsBadgeText === 'boolean')
                  send('count', details.displayActionCountAsBadgeText)
              } else if (name === 'setBadgeText') send('text', details.text)
              else if (name === 'setPopup') send('popup', details.popup)
              else if (name === 'setIcon') {
                if (path) send('path', path)
                else if (imageData) {
                  const image =
                    imageData instanceof ImageData
                      ? imageData
                      : Object.values(imageData).sort((a, b) => Math.abs(a.width - 32) - Math.abs(b.width - 32))[0]
                  const canvas = new OffscreenCanvas(image.width, image.height)
                  canvas.getContext('2d')!.putImageData(image, 0, 0)
                  const small = new OffscreenCanvas(32, 32).getContext('2d')!
                  small.drawImage(canvas, 0, 0, 32, 32)
                  send('pixels', Array.from(small.getImageData(0, 0, 32, 32).data))
                }
              } else {
                const ctx = new OffscreenCanvas(1, 1).getContext('2d')!
                ctx.fillStyle =
                  typeof color === 'string'
                    ? color
                    : `rgba(${color![0]},${color![1]},${color![2]},${(color![3] ?? 255) / 255})`
                ctx.fillRect(0, 0, 1, 1)
                send(
                  name === 'setBadgeTextColor' ? 'color' : 'background',
                  Array.from(ctx.getImageData(0, 0, 1, 1).data),
                )
              }
            } catch {}
            return result
          }
        }
      }
      for (const api of [world.chrome, world.browser]) {
        for (const action of [api?.action, api?.browserAction])
          observe(action, ['setIcon', 'setPopup', 'setBadgeText', 'setBadgeBackgroundColor', 'setBadgeTextColor'])
        observe(api?.declarativeNetRequest, ['setExtensionActionOptions'])
      }
    },
  })
}
