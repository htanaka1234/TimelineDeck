import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRefresh } from '../apps/lite/refresh.mjs'

const now = 1800000000000
const url = 'https://x.com/home'
const tile = { sender: 1, profile: 'a', url, now }
const tick = {
  ...tile,
  type: 'tick',
  state: 'notice',
  location: url,
  available: true,
  display: { refreshSeconds: 120 },
  reserve: 50,
}
const response = {
  ...tile,
  type: 'response',
  path: 'https://x.com/i/api/graphql/hash/HomeTimeline',
  method: 'GET',
  status: 200,
  headers: {
    'x-rate-limit-limit': ['5'],
    'x-rate-limit-remaining': ['4'],
    'x-rate-limit-reset': [String((now + 30000) / 1000)],
  },
}

test('Air reloads a shared page only when visible and respects rate limits on manual refresh', () => {
  const refresh = createRefresh()
  const shared = { ...tick, sharedTimeline: 'source' }
  refresh(response)
  assert.equal(refresh({ ...shared, available: false }).command, undefined)
  assert.equal(refresh(shared).command, 'reload')
  const manual = { ...shared, type: 'manual' }
  assert.equal(refresh(manual), 'reload')
  refresh({ ...response, status: 429, headers: { ...response.headers, 'x-rate-limit-remaining': ['0'] } })
  assert.equal(refresh(manual), undefined)
})

test('Lite keeps the paced deadline while a deck is in the tray', () => {
  const refresh = createRefresh()
  const until = refresh({ ...tile, type: 'park', seconds: 120 })
  assert.equal(until, now + 120000)
  const resumed = refresh({ ...tile, type: 'resume', now: now + 20000 })
  assert.equal(resumed.remaining, 100)
  assert.equal(refresh({ ...tile, type: 'resume', now: until }), undefined)
})

test('Lite reopens only unexpired automatic columns without a fresh load', () => {
  for (const [seconds, path, elapsed, expected] of [
    [30, '/home', 10, 20],
    [30, '/home', 30, null],
    [0, '/home', 1, null],
    [30, '/notifications', 1, null],
    [30, '/notifications/mentions', 1, 29], // Mentions use a regular interval.
  ]) {
    const refresh = createRefresh()
    const input = { ...tile, seconds, url: 'https://x.com' + path }
    refresh({ ...input, type: 'park' })
    const restored = refresh({ ...input, type: 'reopen', now: now + elapsed * 1000 })
    assert.equal(restored && restored.remaining, expected, path)
  }
})

test('Lite holds the last slot while a request is still in flight', () => {
  for (const type of ['finish', 'close']) {
    const refresh = createRefresh()
    refresh(response)
    assert.equal(refresh(tick).command, 'refresh-timeline')
    refresh({ ...response, type: 'started' })
    const other = { ...tick, sender: 2, now: now + 6000 }
    assert.equal(refresh(other).command, undefined)
    refresh({ ...tile, type, now: other.now })
    assert.equal(refresh({ ...other, now: other.now + 1000 }).command, 'refresh-timeline')
  }
})

test('Lite staggers restart after exhaustion and ignores late same-window replies', () => {
  const refresh = createRefresh()
  refresh({ ...response, status: 429, headers: { ...response.headers, 'x-rate-limit-remaining': ['0'] } })
  assert.equal(refresh(response)[0].remaining, 0)
  const at = (sender, ms) => refresh({ ...tick, sender, now: now + ms })
  assert.equal(at(1, 29999).command, undefined)
  assert.equal(at(1, 30000).command, 'refresh-timeline')
  assert.equal(at(2, 30000).command, undefined)
  refresh({
    ...response,
    now: now + 30001,
    headers: {
      ...response.headers,
      'x-rate-limit-reset': [String(now / 1000 + 60)],
    },
  })
  assert.equal(at(2, 30999).command, undefined)
  assert.equal(at(2, 31000).command, 'refresh-timeline')
})

test('Lite keeps the reading pause when idle or power suspension ends', () => {
  for (const left of [8, 3]) {
    const refresh = createRefresh()
    const step = (s, state, available) =>
      refresh({
        ...tick,
        display: { refreshSeconds: 10 },
        now: now + s * 1000,
        state,
        available,
      })
    for (let s = 0; s < 10 - left; s++) step(s, 'ready', true)
    for (let s = 10 - left; s <= 20; s++) {
      const result = step(s, 'paused', s >= 14)
      assert.equal(result.command, undefined)
      if (s >= 14) assert.equal(result.timer.remaining, Math.min(left, 5))
    }
    assert.equal(step(21, 'notice', true).command, 'refresh-timeline')
  }
})

test('Lite sends scheduled commands at the displayed 90 and 180 second intervals', () => {
  const refresh = createRefresh()
  // Six automatic slots over 360 seconds for 1/60 + 1/120 requests per second.
  refresh({
    ...response,
    headers: {
      'x-rate-limit-limit': ['12'],
      'x-rate-limit-remaining': ['12'],
      'x-rate-limit-reset': [String(now / 1000 + 360)],
    },
  })
  const sent = []
  for (let s = 1; s <= 180; s++) {
    for (const sender of [1, 2]) {
      const input = {
        ...tick,
        sender,
        state: 'ready',
        display: { refreshSeconds: sender * 60 },
        now: now + s * 1000,
      }
      const result = refresh(input)
      if (s === 2) assert.equal(result.timer.interval, sender * 90)
      if (result.command) {
        sent.push([sender, s])
        refresh({ ...input, type: 'finish' })
      }
    }
  }
  assert.deepEqual(sent, [
    [1, 90],
    [1, 180],
    [2, 180],
  ])
})

for (const [path, operation] of [
  ['/search?q=test&f=live', 'SearchTimeline'],
  ['/i/lists/123', 'ListLatestTweetsTimeline'],
]) {
  test('Lite recovers only after two missing starts for ' + operation, () => {
    const refresh = createRefresh()
    const url = 'https://x.com' + path
    const column = { ...tick, url, location: url }
    const attempt = (step) => refresh({ ...column, type: 'attempt', step })
    const start = (sender, op) =>
      refresh({
        ...column,
        sender,
        type: 'started',
        method: 'GET',
        path: 'https://x.com/i/api/graphql/hash/' + op,
      })
    refresh(column)
    assert.equal(attempt('capture'), false)
    refresh({ ...column, type: 'wheel' })
    start(1, operation)
    assert.equal(attempt('short'), false)
    start(2, operation)
    assert.equal(attempt('tab'), false)
    start(1, 'HomeTimeline')
    assert.equal(attempt('capture'), true)
    assert.equal(attempt('short'), false)
  })
}

test('Lite matches both Home feeds but excludes unrelated traffic and disabled columns', () => {
  const refresh = createRefresh()
  const disabled = { ...tick, display: { refreshSeconds: 0 } }
  assert.equal(refresh(disabled).command, undefined)
  assert.equal(refresh({ ...disabled, now: now + 60000 }).command, undefined)
  const matches = (operation) =>
    refresh({ ...tile, type: 'matches', method: 'GET', path: 'https://x.com/i/api/graphql/hash/' + operation })
  assert.equal(matches('HomeTimeline'), true)
  assert.equal(matches('HomeLatestTimeline'), true)
  assert.equal(matches('SearchTimeline'), false)
  assert.equal(matches('TweetDetail'), false)
})

test('Lite shares the remaining automatic slot and keeps native readings ahead of page duplicates', () => {
  const refresh = createRefresh()
  assert.equal(refresh(response)[0].remaining, 4)
  const reading = { operation: 'HomeTimeline', limit: 5, remaining: 2, reset: now + 30000, status: 200 }
  assert.equal(refresh({ ...tile, type: 'page', reading }), undefined)
  assert.equal(refresh(tick).command, 'refresh-timeline')
  assert.equal(refresh({ ...tick, sender: 2 }).command, undefined)
  assert.equal(refresh({ ...tick, sender: 3, profile: 'b' }).command, 'refresh-timeline')
  assert.equal(refresh({ ...tick, sender: 4, profile: 'c', reserve: 100 }).command, undefined)
})

test('Lite accepts a page limit when headers are missing and pauses on a reset-only 429', () => {
  const refresh = createRefresh()
  refresh({ ...response, headers: {} })
  const reading = { operation: 'HomeTimeline', status: 200, limit: 5, remaining: 3, reset: now + 30000 }
  refresh({ ...tile, type: 'page', reading })
  assert.equal(refresh(tick).command, undefined)
  refresh({ ...response, status: 429, headers: { 'x-rate-limit-reset': [String(now / 1000 + 60)] } })
  assert.equal(refresh({ ...tick, now: now + 31000 }).timer.wait, 29)
  assert.equal(refresh({ ...tick, now: now + 61000 }).command, 'refresh-timeline')
})

test('Lite checks the current URL, exposure and pending notifications before a refresh', () => {
  const refresh = createRefresh()
  assert.equal(refresh({ ...tick, location: url + '/other' }).command, undefined)
  assert.equal(refresh({ ...tick, available: false }).command, undefined)
  const notifications = {
    ...tick,
    sender: 2,
    url: 'https://x.com/notifications',
    location: 'https://x.com/notifications',
    state: 'ready',
  }
  assert.equal(refresh(notifications).command, undefined)
  assert.equal(refresh({ ...notifications, unreadPending: 3, available: false }).command, undefined)
  assert.equal(refresh({ ...notifications, unreadPending: 3 }).command, 'reload')
})

test('Lite paces only the related operation and ignores a late larger balance', () => {
  const refresh = createRefresh()
  const headers = { ...response.headers, 'x-rate-limit-reset': [String(now / 1000 + 60)] }
  refresh({ ...response, headers })
  const first = { ...tick, state: 'ready', display: { refreshSeconds: 60 } }
  const second = { ...tick, state: 'ready', sender: 2 }
  refresh(first)
  assert.equal(refresh(second).timer.interval, 180)
  assert.equal(refresh({ ...first, now: now + 1000 }).timer.interval, 90)
  const search = 'https://x.com/search?q=lite&f=live'
  assert.equal(refresh({ ...first, sender: 3, url: search, location: search }).timer.interval, 60)
  refresh({ ...response, headers: { ...headers, 'x-rate-limit-remaining': ['3'] } })
  assert.equal(refresh({ ...response, headers })[0].remaining, 3)
  assert.equal(refresh({ ...first, state: 'notice', now: now + 2000 }).command, undefined)
})

test('Lite holds the last five seconds of a paused clock and restarts after completion', () => {
  const refresh = createRefresh()
  const input = { ...tick, display: { refreshSeconds: 10 }, state: 'paused' }
  for (let s = 0; s <= 12; s++) {
    const result = refresh({ ...input, now: now + s * 1000 })
    assert.equal(result.command, undefined)
    if (s >= 5) assert.equal(result.timer.remaining, 5)
  }
  assert.equal(refresh({ ...input, state: 'notice', now: now + 13000 }).command, 'refresh-timeline')
  assert.equal(refresh({ ...input, state: 'notice', now: now + 14000 }).command, undefined)
  assert.equal(refresh({ ...tile, type: 'finish', now: now + 15000 }).remaining, 10)
  assert.equal(refresh({ ...input, state: 'ready', now: now + 16000 }).timer.remaining, 9)
})
