import assert from 'node:assert/strict'
import test from 'node:test'
import { validState } from '../packages/core/src/model.ts'
import { cpu, memory } from './spa/diagnose.mjs'
import { Backend } from './spa/responses.mjs'
import { buildState, presets, rows } from './spa/scenarios.mjs'
import { chunkFiles } from './spa/snapshot.mjs'

test('benchmark scenarios are valid saved states and are identical on every run', () => {
  for (const scenario of Object.values(presets)) {
    const state = buildState(scenario)
    assert.ok(validState(state))
    assert.deepEqual(state, buildState(scenario))
    assert.equal(state.decks.length, scenario.decks)
    const { home = 1, notifications = 1, messages, bookmarks, lists, searches } = scenario
    for (const deck of state.decks)
      assert.equal(deck.columns.length, home + notifications + messages + bookmarks + lists + searches)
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

test('trace analysis counts nested work once and credits built-ins to their caller', () => {
  const at = { pid: 7, tid: 1 }
  const node = (id, parent, functionName, url) => ({
    id,
    parent,
    callFrame: { functionName, url, lineNumber: 0, columnNumber: 0 },
  })
  const cpuProfile = {
    nodes: [
      node(1, undefined, '(root)', ''),
      node(2, 1, 'sync', 'guest.js'),
      node(3, 2, 'querySelector', ''),
      node(4, 1, '(idle)', ''),
    ],
    // The first sample includes starting the profiler and is left out.
    samples: [2, 2, 3, 4],
  }
  const traceEvents = [
    { ...at, name: 'thread_name', args: { name: 'Main' } },
    { ...at, ph: 'X', name: 'RunTask', ts: 0, dur: 11000 },
    { ...at, ph: 'X', name: 'FunctionCall', ts: 1000, dur: 6000 },
    { ...at, ph: 'X', name: 'Layout', ts: 2000, dur: 2000 },
    {
      ...at,
      ph: 'P',
      name: 'ProfileChunk',
      id: '0x1',
      ts: 1,
      args: { data: { cpuProfile, timeDeltas: [800000, 1000, 2000, 9000] } },
    },
  ]
  const result = cpu({ traceEvents }, new Map([[7, 'renderer']]))
  assert.deepEqual(result.events, [
    { name: 'renderer | RunTask', ms: 5 },
    { name: 'renderer | FunctionCall', ms: 4 },
    { name: 'renderer | Layout', ms: 2 },
  ])
  assert.deepEqual(result.sources, [{ name: 'renderer | guest.js', ms: 3 }])
})

test('memory dumps are added up by allocator', () => {
  const size = (mib) => ({ attrs: { size: { value: (mib * 1048576).toString(16) } } })
  const allocators = {
    'v8/main/heap': size(3),
    'v8/main/heap/old': size(2),
    'v8/workers/heap': size(1),
    malloc: size(5),
    'malloc/a': size(4),
  }
  const [row] = memory(
    { traceEvents: [{ ph: 'v', pid: 7, args: { dumps: { allocators } } }] },
    new Map([[7, 'renderer']]),
  )
  assert.deepEqual(row.mib, { v8: 4, malloc: 5, 'v8/main': 3, 'v8/workers': 1 })
})
