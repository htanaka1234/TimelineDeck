import assert from 'node:assert/strict'
import test from 'node:test'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { resolveLayout } from '@timelinedeck/core/layout'
import { parseSettings } from '@timelinedeck/core/settings'
import { filterPosts, timelineSources } from '@timelinedeck/core/shared-timeline'

test('sharing is opt-in and survives settings round trips', () => {
  const state = initialState()
  const read = () => parseSettings(JSON.stringify(state), {}).state.prefs.sharedTimeline
  assert.ok(!read())
  for (const enabled of [true, false]) {
    state.prefs = { ...state.prefs, sharedTimeline: enabled }
    assert.equal(read(), enabled)
  }
  state.prefs.sharedTimeline = 'true'
  assert.throws(read)
})

test('hardware acceleration is on unless the settings turn it off', () => {
  const state = initialState()
  const read = () => parseSettings(JSON.stringify(state), {}).state.prefs.hardwareAcceleration
  assert.notEqual(read(), false)
  for (const enabled of [false, true]) {
    state.prefs = { ...state.prefs, hardwareAcceleration: enabled }
    assert.equal(read(), enabled)
  }
  state.prefs.hardwareAcceleration = 'false'
  assert.throws(read)
})

test('only equivalent timeline requests share a source', () => {
  const profile = { id: id(), name: 'Sample', handle: 'fixture', badge: 'F', color: '#0055ff' }
  const state = register(initialState(), profile)
  const home = () => makeColumn(profile, 'home', defaults)
  const search = (params) => makeColumn(profile, 'search', defaults, 'https://x.com/search?' + params)
  const columns = [
    home(),
    { ...home(), showReposts: false },
    { ...home(), homeTab: 'following' },
    { ...home(), refreshSeconds: 0 },
    search('q=a'),
    search('q=b'),
    search('q=a&f=live'),
    search('q=a&f=user'),
    makeColumn(profile, 'notifications', defaults),
    { ...home(), filter: { regions: ['JP'], languages: [], showRegion: false } },
  ]
  const sources = () => timelineSources(state, columns, new Set())
  assert.equal(sources().size, 0)
  state.prefs = { ...state.prefs, sharedTimeline: true }
  const shared = sources()
  assert.deepEqual(
    [...shared.keys()],
    columns.slice(0, 7).map((c) => c.id),
  )
  assert.deepEqual(
    [...shared.values()].map((s) => s.leader),
    [0, 0, 2, 3, 4, 5, 6].map((i) => columns[i].id),
  )
})

test('the host only accepts one shared page for a saved source and rejects stale URLs', () => {
  const profile = { id: id(), name: 'Sample', handle: 'fixture', badge: 'F', color: '#0055ff' }
  const state = register(initialState(), profile)
  state.prefs = { ...state.prefs, sharedTimeline: true }
  const [deck] = state.decks
  const home = makeColumn(profile, 'home', defaults)
  deck.columns = [home, { ...home, id: id() }]
  const sharedTimeline = timelineSources(state, deck.columns, new Set()).get(home.id).id
  const mount = {
    key: home.id,
    profile: profile.id,
    url: home.url,
    mode: 'column',
    display: defaults,
    sharedTimeline,
  }
  const mounts = [
    { ...mount, url: 'https://x.com/notifications' },
    { ...mount, display: { ...defaults, homeTab: 'following' } },
    mount,
    { ...mount, key: deck.columns[1].id },
  ]
  const resolve = () =>
    resolveLayout(state, { deck: deck.id, mounts }, undefined, new Set([deck.id]), false).mounts
  assert.deepEqual(resolve(), [mount])
  state.prefs.sharedTimeline = false
  assert.deepEqual(resolve(), [])
})

test('blocked words win over allowed quotes and each tile filters its own copy', () => {
  const prefs = {
    blockedWords: [{ id: 'block', pattern: 'hidden', ignoreCase: true }],
    allowedWords: [{ id: 'allow', pattern: 'keep', ignoreCase: false }],
  }
  const posts = [
    { text: 'Hidden', quotedTexts: ['keep'], quote: true },
    { text: 'Post', quotedTexts: ['keep'], quote: true, repost: true },
    { text: 'Other', repost: true },
  ]
  assert.deepEqual(filterPosts(posts, { wordIds: ['block', 'allow'], showReposts: false }, prefs), [posts[1]])
  assert.equal(filterPosts(posts, {}, prefs).length, 3)
  const named = { text: 'Post', fullText: 'Taro reposted\nHanako\nPost' }
  const rule = { id: 'name', pattern: 'Taro', ignoreCase: false }
  const kept = (word) => filterPosts([named], { wordIds: ['name'] }, { blockedWords: [word] }).length
  assert.equal(kept(rule), 1)
  assert.equal(kept({ ...rule, scope: 'post' }), 0)
})
