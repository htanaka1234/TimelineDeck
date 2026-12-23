import { mediaReceiver } from '@timelinedeck/platform/media-transfer'
import { maxMediaBytes, mediaURL } from '@timelinedeck/core/media'
import { chunkBytes } from '@timelinedeck/core/wire-media'
import { readFile, access } from 'node:fs/promises'
import { connectGuest } from '@timelinedeck/core/wire-guest'
import assert from 'node:assert/strict'
import test from 'node:test'
import { initialState } from '@timelinedeck/core/model'
import { openWire } from '@timelinedeck/core/wire'
import { connectDeck } from '@timelinedeck/core/wire-deck'

function loopback(handle = () => {}) {
  let receive
  const send = (message) => receive?.(JSON.stringify({ v: 1, ...message }))
  const sent = []
  const port = {
    subscribe(fn) {
      receive = fn
      return () => {
        receive = undefined
      }
    },
    send(text) {
      const msg = JSON.parse(text)
      sent.push(msg)
      handle(msg, (result) => send({ kind: 'response', id: msg.id, result }), send)
    },
  }
  return { port, send, sent }
}

test('responses correlate across reordering, duplicates and document teardown', async () => {
  const { port, send, sent } = loopback()
  const wire = openWire(port, 1000)
  const a = wire.request('a')
  const b = wire.request('b')
  const reply = (index, result, v = 1) => send({ v, kind: 'response', id: sent[index].id, result })
  reply(1, 5, 2)
  reply(1, 2)
  reply(1, 3)
  reply(0, 1)
  assert.deepEqual(await Promise.all([a, b]), [1, 2])
  await assert.rejects(wire.request('slow', {}, 5), /Timeout/)
  const lost = wire.request('lost')
  wire.close()
  reply(3, 4)
  await assert.rejects(lost, /closed/)
  assert.equal(sent.length, 4)
})

test('JSON deck retains the newest revision and communicates explicit clears', async () => {
  const state = initialState()
  const snapshot = (revision) => ({ revision, state, open: [state.active] })
  const { port, send, sent } = loopback(({ method }, reply, emit) => {
    if (method === 'hello') {
      for (const revision of [1, 3, 2, 3]) emit({ kind: 'event', name: 'snapshot', payload: snapshot(revision) })
      reply({ v: 1, capabilities: [] })
    }
    if (method === 'boot')
      reply({
        ...snapshot(2),
        info: {
          version: '1',
          arch: 'test',
          runtime: { name: 'Test', version: '1' },
          dark: false,
          english: true,
          feed: true,
        },
        avatars: {},
        limits: [],
        idle: false,
      })
    if (method === 'change') reply(snapshot(4))
  })
  const { client, close } = await connectDeck(port)
  const boot = await client.boot()
  assert.equal(boot.revision, 2)
  assert.equal(boot.info.feed, true)
  const seen = []
  const off = client.onSnapshot((value) => seen.push(value.revision))
  for (const revision of [3, 2]) send({ kind: 'event', name: 'snapshot', payload: snapshot(revision) })
  assert.equal(await client.change(state.active, { type: 'preferences', patch: { edge: undefined } }), true)
  assert.deepEqual(sent.at(-1).params.clear, ['edge'])
  for (const revision of [4, 2, 5]) send({ kind: 'event', name: 'snapshot', payload: snapshot(revision) })
  off()
  send({ kind: 'event', name: 'snapshot', payload: snapshot(6) })
  assert.deepEqual(seen, [3, 4, 5])
  close()
})

test('a deck refuses unknown versions and unimplemented capabilities', async () => {
  for (const result of [
    { v: 2, capabilities: [] },
    { v: 1, capabilities: ['desktop'] },
  ]) {
    await assert.rejects(connectDeck(loopback((_, reply) => reply(result)).port), /Unsupported/)
  }
})

test('only an authorized guest frame handles guest events', async () => {
  const { port, send, sent } = loopback((msg, reply) => reply({ v: 1, capabilities: [] }))
  for (const document of [
    { mainFrame: false, url: 'https://x.com/' },
    { mainFrame: false, url: 'https://twitter.com/' },
    { mainFrame: true, url: 'http://x.com/' },
    { mainFrame: true, url: 'https://x.com:8443/' },
    { mainFrame: true, url: 'https://www.x.com/' },
    { mainFrame: true, url: 'https://example.org/' },
  ])
    await assert.rejects(connectGuest(port, document), /Invalid guest/)
  assert.equal(sent.length, 0)
  const { host, reportRate, close } = await connectGuest(port, { mainFrame: true, url: 'https://x.com/' })
  assert.equal(reportRate, undefined)
  assert.equal(host.saveMedia, undefined)
  const commands = []
  host.on('command', (key) => commands.push(key))
  for (const [name, args] of [
    ['command', [3]],
    ['tools', ['quit']],
    ['command', ['reload']],
  ])
    send({ kind: 'event', name, payload: { args } })
  close()
  send({ kind: 'event', name: 'command', payload: { args: ['late'] } })
  assert.deepEqual(commands, ['reload'])
})

test('guest media is acknowledged one chunk at a time, byte-exact and removed after saving', async () => {
  const data = Uint8Array.from({ length: chunkBytes * 2 + 1 }, (_, i) => i % 256)
  let file
  let bytes
  const sink = mediaReceiver(async (path) => {
    file = path
    bytes = await readFile(path)
    return 'ok'
  })
  const { port, sent } = loopback(async (msg, reply) => {
    if (msg.method === 'hello') return reply({ v: 1, capabilities: ['saveMedia'] })
    if (msg.method === 'media.url') return reply('cancel')
    reply(await sink.receive(msg.method, msg.params))
  })
  const { host, close } = await connectGuest(port, { mainFrame: true, url: 'https://x.com/' })
  try {
    assert.equal(await host.saveMedia({ format: 'mp4', bytes: data.buffer }), 'ok')
    assert.deepEqual(bytes, Buffer.from(data))
    assert.equal(sent.filter((m) => m.method === 'media.chunk').length, 3)
    await assert.rejects(access(file), { code: 'ENOENT' })
    assert.equal(await host.saveMedia({ format: 'png', bytes: new ArrayBuffer(0) }), 'error')
    assert.equal(await host.saveMedia({ format: 'image', url: 'https://pbs.twimg.com/media/fixture' }), 'cancel')
    assert.equal(await host.saveMedia({ format: 'mp4', url: 'https://pbs.twimg.com/media/fixture' }), 'error')
    assert.equal(mediaURL('image', 'https://a@pbs.twimg.com/image'), undefined)
  } finally {
    close()
    await sink.close()
  }
})

test('media receiver rejects foreign IDs, unordered chunks and incomplete or oversized files', async () => {
  const a = mediaReceiver(async () => assert.fail('unexpected save'))
  const b = mediaReceiver(async () => assert.fail('foreign save'))
  try {
    const start = (size) => a.receive('media.begin', { size, format: 'png' })
    for (const size of [0, -1, maxMediaBytes + 1]) assert.equal(await start(size), 'error')
    const { id } = await start(maxMediaBytes)
    assert.ok(id)
    assert.equal(await b.receive('media.commit', { id }), 'error')
    assert.equal(await a.receive('media.chunk', { id, offset: 1, data: 'AA==' }), 'error')
    assert.equal(await a.receive('media.commit', { id }), 'error')
    const next = await start(2)
    assert.equal(await a.receive('media.chunk', { id: next.id, offset: 0, data: 'AA==' }), 1)
    assert.equal(await a.receive('media.commit', { id: next.id }), 'error')
    const last = await start(1)
    await a.close()
    assert.equal(await a.receive('media.commit', { id: last.id }), 'error')
  } finally {
    await a.close()
    await b.close()
  }
})

test('only negotiated web operations and valid deck signals reach the UI', async () => {
  const { port, send } = loopback(({ method }, reply) =>
    reply(method === 'hello' ? { v: 1, capabilities: ['web'] } : true),
  )
  const { client, close } = await connectDeck(port)
  assert.ok(await client.capabilities.web.webAddress('tile', 'https://example.org'))
  const received = []
  client.onSignal((signal) => received.push(signal.type))
  const post = {
    url: 'https://x.com/test/status/1',
    author: 'Test',
    text: 'Hello',
    time: 'now',
    language: 'en',
    quote: false,
    reply: false,
    repost: false,
    ad: false,
  }
  for (const [type, value] of [
    ['limits', 'not JSON'],
    ['browsers', '[{"id":"missing-fields"}]'],
    ['browsers', '[{"id":"example","name":"Example","path":"example.exe"}]'],
    ['timeline-posts', JSON.stringify([{ ...post, url: 'https://example.org/' }])],
    ['timeline-posts', JSON.stringify([{ ...post, quotedTexts: [42] }])],
    ['timeline-posts', JSON.stringify([post])],
    ['location', '/bad'],
    ['tools', 'quit'],
    ['timer', '{}'],
    ['limits', '[]'],
    ['loading', '1'],
    ['maximized', '1'],
    ['maximized', 'yes'],
    ['maximized', '0'],
    ['fullscreen', '1'],
    ['fullscreen', 'yes'],
    ['fullscreen', '0'],
    ['post-menu', '1'],
    ['post-menu', 'yes'],
    ['post-menu', '0'],
  ])
    send({ kind: 'event', name: 'signal', payload: { key: 'tile', type, value } })
  assert.deepEqual(received, [
    'browsers',
    'timeline-posts',
    'limits',
    'loading',
    'maximized',
    'maximized',
    'fullscreen',
    'fullscreen',
    'post-menu',
    'post-menu',
  ])
  close()
})
test('page monitoring only relays operation and quota fields', async () => {
  const { port, sent } = loopback((msg, reply) => reply({ v: 1, capabilities: ['pageRates'] }))
  const { reportRate, close } = await connectGuest(port, { url: 'https://twitter.com/home', mainFrame: true })
  reportRate({ status: 429, operation: 'HomeTimeline', url: 'https://x.com/private', profile: 'untrusted' })
  assert.deepEqual(sent.at(-1).payload, { status: 429, operation: 'HomeTimeline' })
  close()
})

test('a guest retains the newest valid initial configuration until it subscribes', async () => {
  const url = 'https://x.com/home'
  const prefs = initialState().prefs
  const config = {
    key: 'home',
    profile: 'a',
    mode: 'column',
    url,
    prefs,
    display: prefs.defaults,
    visible: true,
    initial: true,
    paused: false,
    staging: false,
    busy: false,
    watchNotifications: false,
    lookupRegions: false,
    en: true,
  }
  const event = (patch) => ({ kind: 'event', name: 'config', payload: { args: [{ ...config, ...patch }] } })
  const { port, send } = loopback((msg, reply, emit) => {
    emit(event({ visible: false }))
    reply({ v: 1, capabilities: [] })
    emit(event({ visible: true }))
    emit(event({ display: {} }))
  })
  const { host, close } = await connectGuest(port, { url, mainFrame: true })
  const seen = []
  host.on('config', (value) => seen.push(value.visible))
  send(event({ visible: false }))
  close()
  assert.deepEqual(seen, [true, false])
})

test('URL media validates the source and size at the receiver and clears cancelled files', async (t) => {
  let saved
  let downloads = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    downloads++
    assert.equal(options.redirect, 'error')
    if (url.endsWith('/large'))
      return new Response('body', { headers: { 'content-length': String(maxMediaBytes + 1) } })
    return new Response(Uint8Array.of(137, 80, 78, 71))
  })
  const sink = mediaReceiver(async (path, format) => {
    saved = { path, format, bytes: await readFile(path) }
    return 'cancel'
  })
  try {
    const save = (url) => sink.receive('media.url', { format: 'image', url })
    assert.equal(await save('https://elsewhere.invalid/fixture'), 'error')
    assert.equal(downloads, 0)
    assert.equal(await save('https://pbs.twimg.com/large'), 'error')
    assert.equal(await save('https://pbs.twimg.com/fixture'), 'cancel')
    assert.equal(saved.format, 'png')
    assert.deepEqual(saved.bytes, Buffer.from([137, 80, 78, 71]))
    await assert.rejects(access(saved.path), { code: 'ENOENT' })
  } finally {
    await sink.close()
  }
})
