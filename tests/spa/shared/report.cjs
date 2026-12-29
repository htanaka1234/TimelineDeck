const fs = require('node:fs'),
  assert = require('node:assert/strict')
process.chdir(__dirname + '/../../../.test-spa/shared')
const read = (id) => JSON.parse(fs.readFileSync('mixed-' + id + '.json'))
const operations = [
  'HomeTimeline',
  'SearchTimeline',
  'SearchTimeline',
  'NotificationsTimeline',
  'NotificationsTimeline',
  'ListLatestTweetsTimeline',
  'Bookmarks',
]
const sequence = (events) =>
  events
    .filter(
      ([, k, op, cursor]) => k === 'api' && !cursor && (operations.includes(op) || op === 'ListByRestId'),
    )
    .map((x) => [x[2], x[4], x[6]])
const reference = read('native')
assert.equal(reference.exit, 0)
const cases = []
for (const name of process.argv.slice(2)) {
  const { events, exit, samples } = read(name)
  // Child IPC can arrive after a local server event. Both use the OS clock.
  // Keep receipt order for 1 ms clock skew between the server and Electron.
  for (let i = 1; i < events.length; i++) {
    if (events[i - 1][0] <= events[i][0] + 1) continue
    let j = i
    while (j && events[j - 1][0] > events[i][0] + 1) j--
    events.splice(j, 0, ...events.splice(i, 1))
  }
  assert.equal(exit, 0)
  const at = (k) => events.find((x) => x[1] === k)
  const t = at('inject')[0],
    end = at('ready')[0],
    settled = at('settled')[0]
  assert(at('done') && !at('failure') && !at('bad'))
  assert.notEqual(at('mountedAgain')[2], at('inject')[2])
  assert.equal(at('gone')[2], 'crashed')
  const restored = events.filter((x) => x[0] >= t && x[0] < settled)
  assert.deepEqual(sequence(restored), sequence(reference.events))
  assert(!restored.some((x) => x[1] === 'seen'))
  const wire = []
  let live = null,
    route
  for (const [ts, k, v, id, a, b, product] of events) {
    if (k === 'route') route = v
    if (k === 'admit') {
      assert(!live)
      assert.equal(route, a)
      live = { v, id, route }
    }
    if (k === 'api' && operations.includes(v)) {
      assert(live && !live.received)
      assert.equal(operations[live.v], v)
      assert.equal(route, live.route)
      const url = new URL(route, 'https://x.com')
      if (v === 'SearchTimeline') {
        assert.equal(url.searchParams.get('q'), a)
        assert.equal(url.searchParams.get('f') === 'live' ? 'Latest' : 'Top', product)
      }
      if (v === 'NotificationsTimeline')
        assert.equal(route, a === 'All' ? '/notifications' : '/notifications/mentions')
      if (v === 'ListLatestTweetsTimeline') assert.equal(route, '/i/lists/' + a)
      if (v === 'HomeTimeline') assert.equal(route, '/home')
      if (v === 'Bookmarks') assert.equal(route, '/i/history')
      live.received = true
      wire.push({ ms: ts - t, route, operation: v, cursor: id || 'initial' })
    }
    if (k === 'release') {
      assert(live?.received && live.id === id && live.v === v && a === 200)
      live = null
    }
    if (k === 'seen') {
      assert.equal(v, id)
      assert.equal(route, b === 'Mentions' ? '/notifications/mentions' : '/notifications')
    }
  }
  assert(!live)
  const [, , before, items, scroll] = at('before')
  const [, , after, offsets] = at('immediate'),
    later = at('settled')[3]
  assert.deepEqual(before.forms, after.forms)
  assert.deepEqual(
    at('gone')[4].map((x) => x.key),
    items.map((x) => x.key),
  )
  const statuses = at('ready')[3]
  assert(statuses.every((x) => x === 'restored'))
  const within = (d) => Number.isFinite(d) && Math.abs(d) <= 1
  assert(later.every(within))
  assert(offsets.every(within))
  const windowEvents = restored.filter((x) => x[0] < end)
  const memory = samples?.filter(([ts]) => ts >= t && ts <= end)
  const peak = memory?.length ? Math.max(...memory.map((x) => x[1])) : null
  const count = (k) => windowEvents.filter((x) => x[1] === k).length
  const routes = count('route'),
    api = count('api'),
    reused = windowEvents.filter((x) => x[1] === 'binding' && x[3]).map((x) => x[2])
  assert.deepEqual(reused, [5, 1, 2, 4, 3, 6])
  const apiTotal = api + count('rest') + count('seen')
  const mounted = at('mountedAgain')[0] - t
  const stableApi = restored.filter((x) => ['api', 'rest', 'seen'].includes(x[1])).length
  const settledPeak = samples?.length
    ? Math.max(...samples.filter(([ts]) => ts >= t && ts <= settled).map((x) => x[1]))
    : null
  assert.deepEqual(at('buffer')?.[2], [2.5, 0.75])
  const afterExit = memory?.filter((x) => x[0] > at('gone')[0])
  const newPeak = afterExit?.length ? Math.max(...afterExit.map((x) => x[1])) : null
  const row = {
    name,
    newPeak,
    settledPeak,
    incomplete: live?.id ?? null,
    statuses,
    passed: exit === 0,
    apiTotal,
    stableApi,
    mounted,
    sampleCount: memory?.length,
    peak,
    routes,
    api,
    reused,
    throughSettled: restored.filter((x) => x[1] === 'admit').length,
    ms: end - t,
    requests: wire.filter((x) => x.ms >= 0 && x.ms < end - t).length,
    allRequests: wire.length,
    maxConcurrent: 1,
    blocked: restored.filter((x) => x[1] === 'blockedRead').length,
    scroll,
    offsets,
    later,
    counts: [before.counts, after.counts],
    postRead: events.filter((x) => x[1] === 'readAfter').map((x) => x[4].counts),
    ids: items.map((x) => x.key),
    wire,
  }
  console.log(
    name,
    exit,
    row.ms,
    row.requests,
    peak,
    routes,
    api,
    row.throughSettled,
    row.blocked,
    JSON.stringify(row.counts),
    ...[offsets, later].map((list) =>
      list.every(Number.isFinite) ? Math.max(...list.map(Math.abs)) : 'missing',
    ),
  )
  cases.push(row)
}
fs.writeFileSync('results.json', JSON.stringify({ reference: sequence(reference.events), cases }, null, 2))
