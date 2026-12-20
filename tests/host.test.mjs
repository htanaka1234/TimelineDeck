import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeckClient } from '@timelinedeck/core/deck'
import { guestConfig, isXPage, resolveLayout } from '@timelinedeck/core/layout'
import { defaults, demo, id, initialState, makeColumn, makeWebTile, register } from '@timelinedeck/core/model'
import { tickRefresh } from '@timelinedeck/core/auto-refresh'
import { RateLimits, RefreshClock } from '@timelinedeck/core/refresh'

test('an alternate host keeps its methods and exposes only deck operations', () => {
  class Host {
    privateState = []
    onSnapshot(receive) {
      this.receive = receive
    }
    onPanel() {}
    capabilities = {}
    command(key, action) {
      this.privateState.push([key, action])
    }
  }
  const host = new Host()
  const client = createDeckClient(host)
  client.command('home', 'top')
  assert.deepEqual(host.privateState, [['home', 'top']])
  assert.equal('privateState' in client, false)
  assert.equal(client.capabilities.demo, undefined)
  assert.equal(client.capabilities.desktop, undefined)
})

test('a deck displays the latest committed revision across startup, replies and broadcasts', async () => {
  let publish
  const client = createDeckClient({
    boot: async () => ({ revision: 2 }),
    change: async () => ({ revision: 4 }),
    onSnapshot: (receive) => {
      publish = receive
    },
    onPanel() {},
    capabilities: {},
  })
  publish({ revision: 1 })
  const boot = await client.boot()
  const startup = [boot.revision]
  const unsubscribe = client.onSnapshot(({ revision }) => startup.push(revision))
  assert.deepEqual(startup, [2])
  unsubscribe()
  for (const revision of [1, 3, 2]) publish({ revision })
  const seen = []
  const stop = client.onSnapshot(({ revision }) => seen.push(revision))
  assert.deepEqual(seen, [3])
  assert.equal(await client.change('deck', { type: 'window', patch: { pinSidebar: true } }), true)
  assert.deepEqual(seen, [3, 4])
  for (const revision of [3, 4, 5]) publish({ revision })
  stop()
  publish({ revision: 6 })
  assert.deepEqual(seen, [3, 4, 5])
})

test('a newer broadcast survives a slow boot, and a rejected edit publishes no replacement', async () => {
  let publish
  const client = createDeckClient({
    boot: async () => ({ revision: 1 }),
    change: async () => false,
    onSnapshot(receive) {
      publish = receive
    },
    onPanel() {},
    capabilities: {},
  })
  const boot = client.boot()
  publish({ revision: 2 })
  publish({ revision: 3 })
  const seen = [(await boot).revision]
  client.onSnapshot(({ revision }) => seen.push(revision))
  assert.equal(await client.change('closed', { type: 'window', patch: { pinSidebar: true } }), false)
  assert.deepEqual(seen, [1, 3])
})

test('stale tiles disappear and only open decks trigger unread checks for their account', () => {
  const account = { ...demo, id: id() }
  const other = { ...account, id: id(), handle: 'second' }
  const state = register(register(initialState(), account), other)
  const home = makeColumn(account, 'home', defaults)
  const alerts = makeColumn(account, 'notifications', defaults)
  state.decks[0].columns = [home]
  const second = id()
  state.decks.push({ ...state.decks[0], id: second, columns: [alerts] })
  const mount = { key: home.id, profile: account.id, mode: 'column', url: home.url, display: defaults }
  const layout = { deck: state.active, mounts: [mount, { ...mount, key: id() }, { ...mount, profile: other.id }] }
  const flags = {
    visible: false,
    staging: false,
    paused: false,
    busy: false,
    initial: false,
    lookupRegions: false,
  }
  const open = new Set([state.active])
  const resolve = () => resolveLayout(state, layout, undefined, open, false)
  assert.deepEqual(resolve().mounts, [mount])
  const hidden = guestConfig(mount, resolve(), flags)
  assert.equal(hidden.watchNotifications, false)
  assert.equal(hidden.paused, true)
  open.add(second)
  const replacement = guestConfig(mount, resolve(), { ...flags, staging: true })
  assert.equal(replacement.watchNotifications, true)
  assert.equal(replacement.paused, false)
})

test('a stale browser layout cannot pair a URL with another account’s session', () => {
  const a = { ...demo, id: id() }
  const b = { ...a, id: id(), handle: 'second' }
  const state = register(register(initialState(), a), b)
  const tile = makeWebTile(320, 'https://x.com/one/status/123', a.id)
  state.decks[0].columns = [tile]
  const stale = { mode: 'web', key: tile.id, profile: b.id, url: 'https://example.org/' }
  const layout = { deck: state.active, mounts: [stale] }
  const [mount] = resolveLayout(state, layout, undefined, new Set([state.active]), false).mounts
  assert.equal(mount.profile, a.id)
  assert.equal(mount.url, tile.url)
})

test('a login may mount only for its pending account and a closed search cannot remount', () => {
  const state = initialState()
  const profile = { ...demo, id: id() }
  const login = { key: 'login', mode: 'login', profile: profile.id }
  const layout = { deck: state.active, mounts: [login, { ...login, profile: id() }] }
  const resolve = (panel) => resolveLayout(state, layout, panel, new Set([state.active]), false)
  assert.deepEqual(resolve({ mode: 'login', profile }).mounts, [login])
  assert.deepEqual(resolve().mounts, [])
  const registered = register(state, profile)
  const search = { key: 'search', mode: 'search', profile: profile.id }
  const results = { ...layout, mounts: [search] }
  const open = new Set([state.active])
  assert.deepEqual(resolveLayout(registered, results, search, open, true).mounts, [search])
  assert.deepEqual(resolveLayout(registered, results, undefined, open, false).mounts, [])
  assert.equal(resolveLayout(registered, { ...results, deck: id() }, undefined, open, false), undefined)
})

test('a page gets only the word rules selected for its tile and none on an independent search', () => {
  const block = { id: id(), pattern: 'sale', ignoreCase: true }
  const allow = { ...block, id: id(), pattern: 'news' }
  const prefs = { ...initialState().prefs, blockedWords: [block], allowedWords: [allow] }
  const context = { prefs, en: true, watched: new Set() }
  const flags = { visible: true, paused: false, staging: false, busy: false, initial: false, lookupRegions: false }
  const rules = (mode, wordIds) => guestConfig({ mode, display: { ...defaults, wordIds } }, context, flags).prefs
  assert.deepEqual(rules('column', [block.id]).allowedWords, [])
  assert.deepEqual(rules('column', [allow.id]).blockedWords, [])
  assert.deepEqual(rules('column', [allow.id]).allowedWords, [allow])
  assert.equal(rules('column', []).blockedWords, undefined)
  assert.equal(rules('search', [block.id]).blockedWords, undefined)
})

test('navigation accepts HTTPS X aliases, excluding unrelated sites, explicit credentials and other ports', () => {
  for (const domain of ['x.com', 'twitter.com']) {
    for (const prefix of ['', 'www.', 'mobile.']) assert.ok(isXPage('https://' + prefix + domain + '/home'))
  }
  for (const url of ['http://x.com', 'https://x.com.example.org', 'https://user@x.com', 'https://x.com:444']) {
    assert.equal(isXPage(url), false, url)
  }
})

test('a missed live search retries incrementally, while the list index and top search reload', () => {
  const tick = (path, missedUpdates = 0) =>
    tickRefresh(
      {
        spec: { mode: 'column', profile: 'one', url: 'https://x.com' + path, display: defaults },
        missedUpdates,
        clock: new RefreshClock(),
      },
      {
        state: 'notice',
        available: true,
        sender: 1,
        now: 1000,
        limits: new RateLimits(),
        readActiveDemand: () => 1 / 60,
      },
    ).command
  assert.equal(tick('/i/lists/123'), 'refresh-timeline')
  assert.equal(tick('/alice/lists'), 'reload')
  assert.equal(tick('/search?q=cats&f=live', 1), 'retry-timeline')
  assert.equal(tick('/search?q=cats'), 'reload')
  assert.equal(tick('/search?q=%20&f=live'), 'reload')
})

test('one host can follow Home incrementally and reload notifications only when unread', () => {
  const limits = new RateLimits()
  const target = (url) => ({
    spec: { mode: 'column', profile: 'account', url, display: defaults },
    clock: new RefreshClock(),
    missedUpdates: 0,
  })
  const home = target('https://x.com/home')
  const tick = {
    state: 'notice',
    sender: 1,
    available: true,
    now: 1000,
    limits,
    readActiveDemand: () => home.clock.demand,
  }
  assert.equal(tickRefresh(home, { ...tick, available: false }).command, undefined)
  assert.equal(tickRefresh(home, tick).command, 'refresh-timeline')
  assert.equal(tickRefresh(home, tick).command, undefined)
  const alerts = target('https://x.com/notifications')
  assert.equal(tickRefresh(alerts, tick).command, undefined)
  alerts.unreadPending = 1
  assert.equal(tickRefresh(alerts, tick).command, 'reload')
  limits.setReservePercent(100)
  assert.equal(tickRefresh(alerts, tick).command, undefined)
})
