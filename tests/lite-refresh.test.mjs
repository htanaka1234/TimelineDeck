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

test('Lite keeps the paced deadline while a deck is in the tray', () => {
  const refresh = createRefresh()
  const until = refresh({ ...tile, type: 'park', seconds: 120 })
  assert.equal(until, now + 120000)
  const resumed = refresh({ ...tile, type: 'resume', now: now + 20000 })
  assert.equal(resumed.remaining, 100)
  assert.equal(refresh({ ...tile, type: 'resume', now: until }), undefined)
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
