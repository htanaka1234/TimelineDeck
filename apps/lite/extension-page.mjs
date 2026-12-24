import { dispatch, finish } from './extension-messages.mjs'

// Runs in the tile's isolated world for scripts injected by an extension with activeTab.
// The host relays messages because WebView2 did not start this world for the extension.
if (!globalThis.timelineDeckPage) {
  const { id, send } = globalThis.timelineDeckHost
  const listeners = new Set()
  const calls = new Map()
  let last = 0
  globalThis.timelineDeckPage = {
    receive: (message) => dispatch(listeners, message, { id }),
    settle({ call, error, result }) {
      const { resolve, reject } = calls.get(call) ?? {}
      calls.delete(call)
      if (error) reject?.(Error(error))
      else resolve?.(result)
    },
  }
  globalThis.chrome ??= {}
  Object.defineProperty(globalThis.chrome, 'runtime', {
    configurable: true,
    value: {
      id,
      getURL: (path) => new URL(path, `chrome-extension://${id}/`).href,
      onMessage: {
        addListener: (listener) => void listeners.add(listener),
        removeListener: (listener) => void listeners.delete(listener),
        hasListener: (listener) => listeners.has(listener),
      },
      sendMessage(...args) {
        const callback = typeof args.at(-1) === 'function' ? args.pop() : undefined
        const message = typeof args[0] === 'string' && args.length > 1 ? args[1] : args[0]
        const reply = new Promise((resolve, reject) => {
          calls.set(++last, { resolve, reject })
          globalThis[send](JSON.stringify({ call: last, message }))
        })
        return finish(reply, callback)
      },
    },
  })
}
