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
      emit({ kind: 'event', name: 'snapshot', payload: snapshot(3) })
      reply({ v: 1, capabilities: [] })
    }
    if (method === 'boot')
      reply({
        ...snapshot(2),
        info: { version: '1', arch: 'test', runtime: { name: 'Test', version: '1' }, dark: false, english: true },
        avatars: {},
        limits: [],
        idle: false,
      })
    if (method === 'change') reply(snapshot(4))
  })
  const { client, close } = await connectDeck(port)
  assert.equal((await client.boot()).revision, 2)
  const seen = []
  const off = client.onSnapshot((value) => seen.push(value.revision))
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

test('only negotiated web operations and valid deck signals reach the UI', async () => {
  const { port, send } = loopback(({ method }, reply) =>
    reply(method === 'hello' ? { v: 1, capabilities: ['web'] } : true),
  )
  const { client, close } = await connectDeck(port)
  assert.ok(await client.capabilities.web.webAddress('tile', 'https://example.org'))
  const received = []
  client.onSignal((signal) => received.push(signal.type))
  for (const [type, value] of [
    ['limits', 'not JSON'],
    ['location', '/bad'],
    ['tools', 'quit'],
    ['timer', '{}'],
    ['limits', '[]'],
    ['loading', '1'],
  ])
    send({ kind: 'event', name: 'signal', payload: { key: 'tile', type, value } })
  assert.deepEqual(received, ['limits', 'loading'])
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
