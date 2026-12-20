import { validDisplay, type Display } from './model.ts'
import { pageReading } from './refresh.ts'
import { saveWireMedia } from './wire-media.ts'
import { isXPage, type GuestHost, type GuestMessages } from './layout.ts'
import { openWire, record, type TextPort } from './wire.ts'
import { parseGuestSignal } from './guest-signals.ts'

function validEvent(name: keyof GuestMessages, args: unknown[]): boolean {
  const [first, second] = args
  if (name !== 'tile-number' && name !== 'profile-preview' && args.length !== 1) return false
  switch (name) {
    case 'tile-number':
      return args.length === 0 || (args.length === 1 && Number.isSafeInteger(first))
    case 'heads':
      return (
        Array.isArray(first) && first.every((h) => record(h) && typeof h.id === 'string' && Number.isFinite(h.y))
      )
    case 'profile-preview':
      return (
        args.length <= 2 &&
        typeof first === 'string' &&
        (second === undefined || (record(second) && typeof second.text === 'string'))
      )
    case 'author-regions':
      return record(first) && Object.values(first).every((value) => typeof value === 'string')
    case 'config':
      return (
        record(first) &&
        record(first.prefs) &&
        !!validDisplay(first.display as Display) &&
        (first.mode === 'column' ||
          first.mode === 'login' ||
          first.mode === 'compose' ||
          first.mode === 'search') &&
        ['visible', 'initial', 'paused', 'staging', 'busy', 'watchNotifications', 'lookupRegions', 'en'].every(
          (key) => typeof first[key] === 'boolean',
        ) &&
        typeof first.url === 'string' &&
        isXPage(first.url) &&
        typeof first.key === 'string' &&
        typeof first.profile === 'string'
      )
    case 'command':
      return typeof first === 'string'
  }
}

export async function connectGuest(port: TextPort, document: { url: string; mainFrame: boolean }) {
  if (
    !document.mainFrame ||
    !isXPage(document.url) ||
    !['https://x.com', 'https://twitter.com'].includes(new URL(document.url).origin)
  )
    throw Error('Invalid guest document')
  const wire = openWire(port)
  // The host may publish config alongside the handshake, before startGuest subscribes.
  let pendingConfig: unknown
  const stopBuffering = wire.on('config', (data) => {
    if (record(data) && Array.isArray(data.args) && validEvent('config', data.args)) pendingConfig = data
  })
  const host: GuestHost = {
    on<K extends keyof GuestMessages>(name: K, receive: (...args: GuestMessages[K]) => void) {
      const deliver = (data: unknown) => {
        if (record(data) && Array.isArray(data.args) && validEvent(name, data.args))
          receive(...(data.args as GuestMessages[K]))
      }
      wire.on(name, deliver)
      if (name === 'config') {
        stopBuffering()
        if (pendingConfig) deliver(pendingConfig)
        pendingConfig = undefined
      }
    },
    send(type, value) {
      if (parseGuestSignal(type, value)) wire.emit('guest', { type, value })
    },
  }
  try {
    const hello = await wire.request('hello', { role: 'guest', capabilities: ['pageRates', 'saveMedia'] })
    if (
      !record(hello) ||
      hello.v !== 1 ||
      !Array.isArray(hello.capabilities) ||
      !hello.capabilities.every((name) => name === 'pageRates' || name === 'saveMedia')
    )
      throw Error('Unsupported guest protocol')
    if (hello.capabilities.includes('saveMedia')) host.saveMedia = (media) => saveWireMedia(wire, media)
    const reportRate = hello.capabilities.includes('pageRates')
      ? (value: unknown) => {
          const reading = pageReading(value, Date.now())
          if (reading) wire.emit('rate', reading)
        }
      : undefined
    return { host, reportRate, close: wire.close }
  } catch (error) {
    wire.close()
    throw error
  }
}
