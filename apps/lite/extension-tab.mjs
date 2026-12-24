import { installActiveTab } from '@timelinedeck/core/active-tab'
import { dispatch, finish } from './extension-messages.mjs'

// Runs in extension popups and, from the installed copy, before extension workers.
// WebView2 reports every tile as an active tab, so use the tile whose popup was opened.
const { chrome, caches } = globalThis
const popup = globalThis.timelineDeckPopup
delete globalThis.timelineDeckPopup

if (chrome?.tabs) {
  globalThis.popupTarget = async () => {
    const saved = await (await caches.open('timelinedeck')).match('https://timelinedeck.invalid/tab')
    const target = await saved?.json()
    // The tile may have closed since its popup was last opened.
    return (
      target &&
      chrome.tabs.get(target.id).then(
        () => target,
        () => undefined,
      )
    )
  }
  installActiveTab(popup ? { id: popup.id, windowId: popup.windowId, ...popup.page } : null)
  if (popup) install(popup, chrome.webview)
}

function install({ id, windowId, page, capture, script, downloader }, host) {
  const calls = new Map()
  let last = 0
  host.addEventListener('message', ({ data }) => {
    if (data.call) return void receive(data)
    const call = calls.get(data.id)
    calls.delete(data.id)
    if (data.error) call?.reject(Error(data.error))
    else call?.resolve(data.result)
  })
  const ask = (method, details) =>
    new Promise((resolve, reject) => {
      calls.set(++last, { resolve, reject })
      host.postMessage({ id: last, method, ...details })
    })
  const { tabs, windows, scripting, runtime } = chrome
  for (const name of ['getCurrent', 'getLastFocused'])
    windows[name] = (info, callback) =>
      finish(
        windows.get(windowId, typeof info === 'function' ? {} : (info ?? {})),
        typeof info === 'function' ? info : callback,
      )

  const create = tabs.create.bind(tabs)
  tabs.create = (details, callback) => {
    const url = details.url && new URL(details.url, location.href)
    if (url?.origin !== location.origin) return create(details, callback)
    return finish(ask('open', { url: url.href }), callback)
  }

  // WebView2 never answers a permission prompt. Treat it as declined, except for downloads:
  // Air saves those itself with the user's download settings.
  const { permissions } = chrome
  const saves = !chrome.downloads && !!runtime.getManifest().optional_permissions?.includes('downloads')
  if (permissions) {
    const contains = permissions.contains.bind(permissions)
    const allowed = async (query) => {
      const others = query.permissions?.filter((name) => !saves || name !== 'downloads') ?? []
      return (!others.length && !query.origins?.length) || contains({ ...query, permissions: others })
    }
    permissions.contains = permissions.request = (query, callback) => finish(allowed(query), callback)
  }
  if (saves) {
    const event = { addListener() {}, removeListener() {}, hasListener: () => false }
    chrome.downloads = {
      onChanged: event,
      onCreated: event,
      search: (_, callback) => finish(Promise.resolve([]), callback),
      download: (details, callback) => finish(save(details), callback),
    }
  }

  if (capture)
    tabs.captureVisibleTab = (...args) => {
      const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined
      const target = typeof args[0] === 'number' ? args.shift() : windowId
      const { format, quality } = args.find((value) => value) ?? {}
      const allowed = target === windowId || target === windows.WINDOW_ID_CURRENT
      return finish(
        allowed ? ask('capture', { format, quality }) : Promise.reject(Error('No active tile')),
        callback,
      )
    }

  const listeners = new Set()
  const { onMessage } = runtime
  const add = onMessage.addListener.bind(onMessage)
  const remove = onMessage.removeListener.bind(onMessage)
  onMessage.addListener = (listener) => {
    listeners.add(listener)
    add(listener)
  }
  onMessage.removeListener = (listener) => {
    listeners.delete(listener)
    remove(listener)
  }
  const sendToWorker = runtime.sendMessage.bind(runtime)

  // A script that the host ran in the tile called chrome.runtime.sendMessage.
  async function receive({ call, message }) {
    const reply = { method: 'reply', call }
    const sender = { id: runtime.id, frameId: 0, tab: { id, windowId, active: true, ...page }, url: page?.url }
    try {
      reply.result = await (listeners.size ? dispatch(listeners, message, sender) : sendToWorker(message))
    } catch (error) {
      reply.error = String(error?.message ?? error)
    }
    host.postMessage(reply)
  }

  if (script && scripting) {
    const sendToTab = tabs.sendMessage.bind(tabs)
    tabs.sendMessage = (tabId, message, options, callback) => {
      if (typeof options === 'function') [options, callback] = [undefined, options]
      const result = sendToTab(tabId, message, options ?? {}).catch((error) => {
        if (tabId !== id || options?.frameId || !String(error).includes('Receiving end does not exist'))
          throw error
        return ask('send', { message })
      })
      return finish(result, callback)
    }
    const execute = scripting.executeScript.bind(scripting)
    scripting.executeScript = (details, callback) => {
      const run = async () => {
        try {
          return await execute(details)
        } catch (error) {
          const { tabId, frameIds, documentIds } = details.target
          // WebView2 cannot grant activeTab. The host runs the script in the tile's top frame instead.
          if (!String(error).includes('Cannot access contents of') || tabId !== id) throw error
          if (documentIds || (frameIds && !frameIds.includes(0))) throw error
          const code = details.func
            ? [`(${details.func})(...${JSON.stringify(details.args ?? [])})`]
            : await Promise.all(details.files.map((file) => fetch(runtime.getURL(file)).then((r) => r.text())))
          const result = await ask('script', { code, main: details.world === 'MAIN' })
          return [{ frameId: 0, result }]
        }
      }
      return finish(run(), callback)
    }
  }

  if (downloader) {
    let clicked = false
    addEventListener(
      'click',
      (event) => {
        clicked = event.isTrusted
        setTimeout(() => (clicked = false))
      },
      true,
    )
    runtime.sendMessage = (message, ...args) => {
      if (message?.type !== 'downloadImages' || !message.imagesToDownload) return sendToWorker(message, ...args)
      const saved = clicked ? ask('save', { urls: message.imagesToDownload }) : Promise.resolve()
      clicked = false
      return finish(saved, args.at(-1))
    }
  }
}

let saved = 0

// WebView2 cannot download filesystem: URLs, and fetch cannot read them.
async function save({ url, filename }) {
  if (!['blob:', 'filesystem:'].some((scheme) => url.startsWith(scheme + location.origin + '/')))
    throw Error('Only files created by this extension can be saved')
  const file = await new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('GET', url)
    request.responseType = 'blob'
    request.onload = () => resolve(request.response)
    request.onerror = () => reject(Error('Cannot read the file'))
    request.send()
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download = (filename ?? new URL(url).pathname).split('/').at(-1)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
  return ++saved
}
