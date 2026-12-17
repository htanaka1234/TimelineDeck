import { contextBridge } from 'electron'

type ExtensionAPI = {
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
  },
})
