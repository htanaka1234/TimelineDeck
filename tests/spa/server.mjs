import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import http2 from 'node:http2'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { PNG } from 'pngjs'
import { selfSigned } from './certificate.mjs'
import { adaptTimeline } from './contract.mjs'
import { Backend, rest, settings, userResult, viewer } from './responses.mjs'

const placeholders = { '<string>': '', '<number>': 0, '<boolean>': false }
const fill = (value) => {
  if (typeof value === 'string') return placeholders[value] ?? value
  if (Array.isArray(value)) return value.map(fill)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item)]))
}

// The captured shell only holds types. Sign in a synthetic account instead.
function signedIn({ state, meta }, now) {
  const next = fill({ ...state, featureSwitch: null })
  const { legacy, ...user } = userResult(viewer)
  Object.assign(next.session, { user_id: viewer.id, country: 'JP', language: 'ja', guestId: '1', isLoaded: true })
  Object.assign(next.settings.local, { scale: 'normal', themeColor: 'blue500' })
  Object.assign(next.settings.remote, { fetchStatus: 'loaded' })
  Object.assign(next.settings.remote.settings, settings)
  next.entities.users.entities[viewer.id] = {
    ...legacy,
    ...user.core,
    id_str: viewer.id,
    profile_image_url_https: user.avatar.image_url,
    is_blue_verified: false,
    protected: false,
    verified: false,
    following: false,
  }
  next.entities.users.fetchStatus[viewer.id] = 'loaded'
  next.featureSwitch = {
    ...state.featureSwitch,
    user: {
      ...state.featureSwitch.user,
      impression_pointers: {},
      impressions: {},
      keysRead: {},
      settingsVersion: '',
    },
    debug: {},
    featureSetToken: '',
    isLoaded: true,
    isLoading: false,
    customOverrides: {},
  }
  const data = { ...fill(meta), isLoggedIn: true, userId: viewer.id, userHash: '', serverDate: now }
  return [next, data]
}

// Photo-like noise keeps image decoding and transfer sizes away from trivial flat fills.
const pictures = new Map()
const variants = 6
export function picture(key, width, height) {
  // A few variants suffice, since the browser still fetches and decodes every address on its own.
  const variant = createHash('md5').update(key).digest()[0] % variants
  const id = `${variant}/${width}x${height}`
  if (pictures.has(id)) return pictures.get(id)
  const seed = createHash('md5')
    .update('variant' + variant)
    .digest()
  const png = new PNG({ width, height })
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4
      const grain = ((x * 73 + y * 151 + ((x * y) >> 3)) & 15) - 8
      const wave = 40 * Math.sin((x * (1 + seed[3] / 64)) / 90) + 40 * Math.cos((y * (1 + seed[4] / 64)) / 70)
      for (let c = 0; c < 3; c++) png.data[at + c] = Math.max(0, Math.min(255, 60 + seed[c] / 2 + wave + grain))
      png.data[at + 3] = 255
    }
  const body = PNG.sync.write(png, { deflateLevel: 3 })
  pictures.set(id, body)
  return body
}

// Reports the first frame that shows content. Added identically for both apps.
const probe = `<script>(function check() {
  if (document.querySelector('[data-testid=primaryColumn] [data-testid=cellInnerDiv]') && document.visibilityState === 'visible')
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      performance.mark('bench-content')
      navigator.sendBeacon('/bench/content', JSON.stringify({ url: location.href, ms: performance.now() }))
    }) })
  else setTimeout(check, 50)
})()</script>`

export async function startServer(
  { shell, files, dir },
  { delay = 0, log, backend = new Backend(), contract, handleRest, observeRequest } = {},
) {
  const { key, cert, spki } = selfSigned('TimelineDeck benchmark')
  let requests = []
  const unknown = new Map()
  const [before, after] = shell.page.split('/*STATE*/')
  const server = http2.createSecureServer({ key, cert, allowHTTP1: true })

  function document(response) {
    const [state, meta] = signedIn(shell, Date.now())
    const json = (value) => JSON.stringify(value).replaceAll('<', '\\u003c')
    const account = String(Math.random()).slice(2)
    response.setHeader('set-cookie', [
      `twid=u%3D${viewer.id}; Path=/; Domain=.x.com; Max-Age=31536000; Secure; SameSite=None`,
      'ct0=bench; Path=/; Domain=.x.com; Max-Age=31536000; Secure; SameSite=Lax',
      `auth_token=bench${account}; Path=/; Domain=.x.com; Max-Age=31536000; Secure; HttpOnly; SameSite=None`,
    ])
    const page = `${before}window.__INITIAL_STATE__=${json(state)};window.__META_DATA__=${json(meta)};${after}`
    return ['text/html; charset=utf-8', '<!DOCTYPE html>' + page.replace('</head>', probe + '</head>')]
  }

  async function answer(request, response, url, body) {
    const now = Date.now()
    const { hostname, pathname } = url
    if (hostname === 'video.twimg.com' && backend.clip && pathname === '/clip.mp4') return ['video/mp4', backend.clip]
    if (hostname === 'abs.twimg.com') {
      const file = files[url.origin + pathname]
      if (!file) return
      response.setHeader('content-type', file.type)
      response.setHeader('cache-control', 'public, max-age=31536000')
      if (file.encoding) response.setHeader('content-encoding', file.encoding)
      return createReadStream(join(dir, file.path))
    }
    if (hostname === 'pbs.twimg.com') {
      const size = pathname.match(/\/([\w-]+)\.(\d+)x(\d+)/)
      const limit = { small: 680, thumb: 150, '360x360': 360, '240x240': 240 }[url.searchParams.get('name')] ?? 900
      const scale = size ? Math.min(1, limit / Math.max(size[2], size[3])) : 1
      const [width, height] = size ? [size[2], size[3]].map((n) => Math.round(n * scale)) : [48, 48]
      response.setHeader('cache-control', 'public, max-age=31536000')
      return ['image/png', picture(size?.[1] ?? pathname, width, height)]
    }
    if (pathname.endsWith('/live_pipeline/events')) {
      // X keeps this stream open for each page and sends almost nothing on it.
      const stream = new PassThrough()
      const config = { session_id: 'bench', subscription_ttl_millis: 120000, heartbeat_millis: 25000 }
      stream.write(JSON.stringify({ topic: '/system/config', payload: { config } }) + '\r\n')
      response.on('close', () => stream.destroy())
      response.setHeader('content-type', 'text/event-stream; charset=utf-8')
      return stream
    }
    const json = handleRest?.(url, request.method, body) ?? rest(url)
    if (json) return ['application/json; charset=utf-8', JSON.stringify(json)]
    if (!/(^|\.)x\.com$/.test(hostname)) return
    if (pathname === '/bench/content') {
      requests.push({ type: 'content', at: now, ...JSON.parse(body) })
      return ['text/plain', '']
    }
    const operation = pathname.match(/\/graphql\/[\w-]+\/(\w+)$/)?.[1]
    if (operation) {
      const sent =
        request.method === 'POST' ? JSON.parse(body || '{}').variables : url.searchParams.get('variables')
      const variables = typeof sent === 'string' ? JSON.parse(sent) : (sent ?? {})
      const original = backend.graphql(operation, variables, now)
      const data = contract ? adaptTimeline(original, operation, contract) : original
      if (!data) {
        requests.push({ type: 'unsupported', at: now, operation })
        return
      }
      const account = request.headers.cookie?.match(/auth_token=(\w+)/)?.[1] ?? ''
      for (const [name, value] of Object.entries(backend.rate(account, operation, now)))
        response.setHeader(name, value)
      requests.push({
        type: 'graphql',
        at: now,
        operation,
        variables,
        polling: !!request.headers['x-twitter-polling'],
      })
      return ['application/json; charset=utf-8', JSON.stringify({ data })]
    }
    if (request.method === 'GET' && request.headers.accept?.includes('text/html')) {
      requests.push({ type: 'document', at: now, url: url.href })
      if (backend.about && pathname.endsWith('/about')) return ['text/html; charset=utf-8', backend.about]
      const profile = backend.profilePage?.(pathname)
      if (profile) return ['text/html; charset=utf-8', profile]
      return document(response)
    }
  }

  server.on('request', async (request, response) => {
    const url = new URL(request.url, 'https://' + (request.headers[':authority'] ?? request.headers.host))
    response.on('error', () => {})
    try {
      let body = ''
      for await (const chunk of request) body += chunk
      const origin = request.headers.origin
      if (origin) {
        response.setHeader('access-control-allow-origin', origin)
        response.setHeader('access-control-allow-credentials', 'true')
        response.setHeader(
          'access-control-expose-headers',
          'x-rate-limit-limit, x-rate-limit-remaining, x-rate-limit-reset',
        )
      }
      if (request.method === 'OPTIONS') {
        response.setHeader('access-control-allow-headers', request.headers['access-control-request-headers'] ?? '')
        response.setHeader('access-control-allow-methods', 'GET, POST, PUT, DELETE')
        response.setHeader('access-control-max-age', '600')
        return response.end()
      }
      // The same artificial round trip for both apps. Zero leaves only local work.
      observeRequest?.(url, response)
      if (delay) await wait(delay)
      const result = await answer(request, response, url, body)
      if (!result) {
        const name = `${request.method} ${url.hostname}${url.pathname}`
        unknown.set(name, (unknown.get(name) ?? 0) + 1)
        log?.(name, url.search.slice(0, 300), body.slice(0, 300))
        response.statusCode = 404
        response.setHeader('content-type', 'application/json')
        return response.end('{}')
      }
      if (!Array.isArray(result)) return result.pipe(response)
      response.setHeader('content-type', result[0])
      response.end(result[1])
    } catch (error) {
      log?.('ERROR', url.href, error.stack)
      if (!response.headersSent) response.statusCode = 500
      response.end()
    }
  })
  server.on('sessionError', () => {})
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const sockets = new Set()
  server.on('connection', (socket) => {
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
  })
  return {
    port: server.address().port,
    spki,
    unknown,
    // Starts the same scenario again. Timelines are relative to this moment, so
    // every launch of either app sees the same posts at the same offsets.
    restart() {
      backend = new Backend()
      requests = []
    },
    requests: () => requests,
    close() {
      for (const socket of sockets) socket.destroy()
      server.close()
    },
  }
}
