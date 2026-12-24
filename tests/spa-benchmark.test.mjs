import assert from 'node:assert/strict'
import test from 'node:test'
import { validState } from '../packages/core/src/model.ts'
import { Backend } from './spa/responses.mjs'
import { buildState, presets, rows } from './spa/scenarios.mjs'
import { chunkFiles } from './spa/snapshot.mjs'

test('benchmark scenarios are valid saved states and are identical on every run', () => {
  for (const scenario of Object.values(presets)) {
    const state = buildState(scenario)
    assert.ok(validState(state))
    assert.deepEqual(state, buildState(scenario))
    assert.equal(state.decks.length, scenario.decks)
    const { messages, bookmarks, lists, searches } = scenario
    for (const deck of state.decks) assert.equal(deck.columns.length, 2 + messages + bookmarks + lists + searches)
  }
  assert.throws(() => rows({ x: 0, y: 0, width: 1000, height: 900 }, 3), /at least 320/)
})

test('simulated timelines continue from both cursors without gaps', () => {
  const start = Date.now()
  const read = (cursor, now) => {
    const data = new Backend(start).graphql('ListLatestTweetsTimeline', { listId: '1', count: 20, cursor }, now)
    const { entries } = data.list.tweets_timeline.timeline.instructions[0]
    const value = (type) => entries.find((entry) => entry.content.cursorType === type)?.content.value
    return {
      ids: entries.filter((e) => e.entryId.startsWith('tweet-')).map((e) => e.entryId),
      top: value('Top'),
      bottom: value('Bottom'),
    }
  }
  const first = read(undefined, start)
  assert.equal(first.ids.length, 20)
  assert.deepEqual(read(first.top, start).ids, [])
  const later = start + 5 * 60000
  const newer = read(first.top, later).ids
  assert.ok(newer.length > 0)
  assert.deepEqual([...newer, ...first.ids].slice(0, 20), read(undefined, later).ids)
  const older = read(first.bottom, later).ids
  assert.equal(new Set([...first.ids, ...older]).size, 40)
})

test('chunk names are read from the webpack runtime', () => {
  const page = 't.u=e=>(({12:"bundle.Home"})[e]||e)+"."+({12:"aa",34:"bb"})[e]+"a.js"'
  assert.deepEqual(chunkFiles(page), ['bundle.Home.aaa.js', '34.bba.js'])
})
