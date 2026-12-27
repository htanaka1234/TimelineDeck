import { createDeckClient, type DeckHost } from './deck.ts'
import { postUrl, validState, type Boot, type Snapshot, type RestorePreview } from './model.ts'
import type { Panel } from './panels.ts'
import { openWire, record, type TextPort } from './wire.ts'

function snapshot(value: unknown): value is Snapshot & Record<string, unknown> {
  return (
    record(value) &&
    Number.isSafeInteger(value.revision) &&
    Number(value.revision) >= 0 &&
    Array.isArray(value.open) &&
    value.open.every((id) => typeof id === 'string') &&
    validState(value.state as Snapshot['state'])
  )
}

function panel(value: unknown): value is Panel {
  if (!record(value)) return false
  switch (value.mode) {
    case 'storage':
      return true
    case 'settings':
      return value.page === undefined || Number.isInteger(value.page)
    case 'login':
    case 'setup':
      return record(value.profile) && typeof value.profile.id === 'string'
    case 'compose':
      return (
        typeof value.profile === 'string' && typeof value.deck === 'string' && typeof value.primary === 'string'
      )
    case 'search':
      return typeof value.profile === 'string' && typeof value.url === 'string'
    case 'edit':
      return (
        typeof value.column === 'string' &&
        (value.confirmRemove === undefined || typeof value.confirmRemove === 'boolean')
      )
    case 'detail':
      return typeof value.post === 'string'
    case 'picture':
      return typeof value.src === 'string'
    case 'add':
      return typeof value.profile === 'string'
    default:
      return false
  }
}

function validLimits(value: unknown) {
  return (
    Array.isArray(value) &&
    value.every(
      (r) =>
        record(r) &&
        typeof r.profile === 'string' &&
        typeof r.operation === 'string' &&
        [r.limit, r.remaining, r.reset, r.windowStart].every(Number.isSafeInteger),
    )
  )
}

// These signals carry serialized values in the existing DeckHost contract.
function validSignal(type: string, value: string | undefined, web: boolean) {
  switch (type) {
    case 'updates':
      return (
        !!value &&
        /^(checking|downloading|ready|current|failed|(?:zip|ready (?:zip|installer)) \d+\.\d+\.\d+(?:-(?:alpha|beta)\.\d+(?:\.\d+){0,2})?)$/.test(
          value,
        )
      )
    case 'maximized':
    case 'post-menu':
    case 'fullscreen':
      return value === '0' || value === '1'
    case 'caption':
      return value === 'leave'
    case 'location':
      return !value || !!URL.parse(value)
    case 'theme':
    case 'idle':
    case 'focus':
    case 'edge':
    case 'tile-numbers':
    case 'close':
    case 'resize-column':
    case 'expand':
    case 'auto':
    case 'loading':
    case 'error':
    case 'still':
    case 'identity':
    case 'auth-options':
    case 'avatar':
    case 'key':
    case 'reveal-column':
    case 'guarded':
    case 'reloadFailed':
    case 'reloadSucceeded':
    case 'clearFailed':
    case 'post-search':
    case 'menu':
    case 'image':
    case 'prior':
    case 'drop':
      return true
    case 'timer':
    case 'timeline-posts':
    case 'limits':
    case 'browsers':
    case 'addons':
    case 'web-navigation':
    case 'listName':
      break
    default:
      return false
  }
  if (!value) return false
  let data: unknown
  try {
    data = JSON.parse(value)
  } catch {
    return false
  }
  if (type === 'limits') return validLimits(data)
  if (type === 'addons')
    return (
      Array.isArray(data) &&
      data.every(
        (a) =>
          record(a) &&
          typeof a.key === 'string' &&
          typeof a.name === 'string' &&
          typeof a.version === 'string' &&
          record(a.profiles) &&
          Object.values(a.profiles).every((value) => typeof value === 'boolean'),
      )
    )
  if (type === 'browsers')
    return (
      Array.isArray(data) &&
      data.every(
        (b) => record(b) && typeof b.id === 'string' && typeof b.name === 'string' && typeof b.path === 'string',
      )
    )
  if (type === 'timeline-posts')
    return (
      Array.isArray(data) &&
      data.every(
        (p) =>
          record(p) &&
          typeof p.url === 'string' &&
          !!p.url &&
          postUrl(p.url) === p.url &&
          [p.author, p.text, p.language, p.time].every((v) => typeof v === 'string') &&
          [p.quote, p.reply, p.repost, p.ad].every((v) => typeof v === 'boolean') &&
          (p.fullText === undefined || typeof p.fullText === 'string') &&
          (p.quotedTexts === undefined ||
            (Array.isArray(p.quotedTexts) && p.quotedTexts.every((v) => typeof v === 'string'))),
      )
    )
  if (!record(data)) return false
  if (type === 'timer')
    return (
      [data.base, data.interval, data.remaining, data.wait].every(Number.isFinite) &&
      typeof data.paused === 'boolean' &&
      typeof data.refreshing === 'boolean'
    )
  if (type === 'listName') return typeof data.id === 'string' && typeof data.name === 'string'
  return (
    web &&
    typeof data.url === 'string' &&
    typeof data.back === 'boolean' &&
    typeof data.forward === 'boolean' &&
    typeof data.failed === 'boolean'
  )
}

export async function connectDeck(port: TextPort) {
  // A settings snapshot can contain 16 MiB of JSON plus the response envelope.
  const wire = openWire(port, 15000, 20 * 1024 * 1024)
  async function invoke(method: string, params: object) {
    if ((await wire.request(method, params)) !== null) throw Error('Expected empty result')
  }
  const host: DeckHost = {
    capabilities: {},
    async boot() {
      const boot = await wire.request('boot')
      if (
        !record(boot) ||
        !record(boot.info) ||
        !record(boot.avatars) ||
        !record(boot.info.runtime) ||
        typeof boot.info.runtime.name !== 'string' ||
        typeof boot.info.runtime.version !== 'string' ||
        typeof boot.info.version !== 'string' ||
        typeof boot.info.arch !== 'string' ||
        typeof boot.info.dark !== 'boolean' ||
        typeof boot.info.english !== 'boolean' ||
        !Object.values(boot.avatars).every((value) => typeof value === 'string') ||
        !validLimits(boot.limits) ||
        typeof boot.idle !== 'boolean' ||
        (boot.panel !== undefined && !panel(boot.panel)) ||
        !snapshot(boot)
      )
        throw Error('Invalid boot')
      return {
        ...boot,
        info: {
          ...boot.info,
          feed: boot.info.feed === true,
          rateMonitoring:
            boot.info.rateMonitoring === 'page' || boot.info.rateMonitoring === 'native'
              ? boot.info.rateMonitoring
              : 'none',
        },
      } as Boot
    },
    async change(deck, change) {
      // JSON drops undefined. Carry explicit patch deletions separately.
      const clear =
        'patch' in change
          ? Object.entries(change.patch)
              .filter(([, v]) => v === undefined)
              .map(([key]) => key)
          : []
      const result = await wire.request('change', { deck, change, clear })
      if (typeof result !== 'boolean' && !snapshot(result)) throw Error('Invalid change response')
      return result
    },
    navigate: (id) => invoke('navigate', { id }),
    panel: (panel) => invoke('panel', { panel }),
    async link(url, profile, shift, tile) {
      const result = await wire.request('link', { url, profile, shift, tile })
      if (typeof result !== 'boolean') throw Error('Invalid link response')
      return result
    },
    sync: (layout) => wire.emit('sync', { layout }),
    command: (key, action) => wire.emit('command', { key, action }),
    onSnapshot: (receive) =>
      wire.on('snapshot', (value) => {
        if (snapshot(value)) receive(value)
      }),
    onPanel: (receive) =>
      wire.on('panel', (value) => {
        if (panel(value)) receive(value)
      }),
    onSignal: (receive) =>
      wire.on('signal', (value) => {
        if (
          record(value) &&
          typeof value.key === 'string' &&
          typeof value.type === 'string' &&
          (value.value === undefined || typeof value.value === 'string') &&
          (value.profile === undefined || typeof value.profile === 'string') &&
          validSignal(value.type, value.value, !!client.capabilities.web)
        )
          receive({ key: value.key, type: value.type, value: value.value, profile: value.profile })
      }),
  }
  // Subscribe before the handshake so an early broadcast survives startup.
  const client = createDeckClient(host)
  try {
    const hello = await wire.request('hello', { role: 'deck', capabilities: ['web', 'storage'] })
    if (
      !record(hello) ||
      hello.v !== 1 ||
      !Array.isArray(hello.capabilities) ||
      !hello.capabilities.every((name) => name === 'web' || name === 'storage')
    )
      throw Error('Unsupported deck protocol')
    if (hello.capabilities.includes('storage')) {
      const choose = (kind: string) => wire.request('picker', { kind }, 300000)
      client.capabilities.storage = {
        async pickSettings(source) {
          const result = await choose(source === 'electron' ? 'electron' : 'open')
          if (result === null || result === 'invalid') return result
          if (
            !record(result) ||
            typeof result.id !== 'string' ||
            typeof result.file !== 'string' ||
            !Number.isSafeInteger(result.profiles) ||
            !Number.isSafeInteger(result.decks) ||
            !record(result.storage) ||
            typeof result.storage.profile !== 'string' ||
            typeof result.storage.session !== 'string'
          )
            throw Error('Invalid restore preview')
          return result as RestorePreview
        },
        async pickDirectory() {
          const path = await choose('folder')
          return typeof path === 'string' ? path : null
        },
        async exportSettings() {
          return (await choose('save')) === true
        },
        async applyStorage(paths, restore) {
          return (await wire.request('applyStorage', { paths, restore })) === true
        },
      }
    }
    if (hello.capabilities.includes('web')) {
      client.capabilities.web = {
        async webAddress(tile, url, shift) {
          const result = await wire.request('webAddress', { tile, url, shift })
          if (typeof result !== 'boolean') throw Error('Invalid web address result')
          return result
        },
      }
    }
    return { client, close: wire.close, request: wire.request, on: wire.on }
  } catch (error) {
    wire.close()
    throw error
  }
}
