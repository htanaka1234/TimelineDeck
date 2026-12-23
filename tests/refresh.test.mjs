import assert from 'node:assert/strict'
import test from 'node:test'
import { tickRefresh } from '@timelinedeck/core/auto-refresh'
import {
  RateLimits,
  RefreshClock,
  timelineOperation,
  defaultOperation,
  rateBudget,
} from '@timelinedeck/core/refresh'
const start = 1_797_079_200_000
function headers(remaining, seconds = 120, limit = 50) {
  return {
    'x-rate-limit-limit': [String(limit)],
    'X-Rate-Limit-Remaining': [String(remaining)],
    'x-rate-limit-reset': [String(start / 1000 + seconds)],
  }
}
const search = 'account/SearchTimeline'
const demand = () => 1 / 60 + 1 / 120

test('refresh ticks read active demand only when a current budget has capacity', () => {
  const limits = new RateLimits()
  const target = {
    spec: {
      mode: 'column',
      profile: 'account',
      url: 'https://x.com/search?q=a',
      display: { refreshSeconds: 60 },
    },
    clock: new RefreshClock(),
    operation: 'SearchTimeline',
    missedUpdates: 0,
  }
  let reads = 0
  const tick = (now) =>
    tickRefresh(target, {
      state: 'ready',
      available: true,
      sender: 1,
      now,
      limits,
      readActiveDemand() {
        reads++
        return target.clock.demand + 1 / 120
      },
    }).timer

  assert.equal(tick(start).interval, 60)
  limits.observe(search, 1, headers(27), 200, start)
  assert.equal(tick(start).interval, 90)
  limits.observePage(search, 1, { operation: 'SearchTimeline', status: 429 }, start)
  assert.equal(tick(start).wait, 60)
  assert.equal(tick(start + 120000).interval, 60)
  limits.observe(search, 1, headers(25, 240), 200, start + 120000)
  assert.equal(tick(start + 120000).wait, 120)
  assert.equal(reads, 1)
})

test('quiet gestures release their reservation but a slow request retains the final automatic slot', () => {
  const limits = new RateLimits()
  limits.observe(search, 1, headers(26), 200, start)
  assert.ok(limits.take(search, 1, start))
  assert.ok(limits.take(search, 2, start + 5000))
  limits.begin(search, 31, 2)
  assert.ok(!limits.take(search, 3, start + 20000))
  limits.end(search, 31)
  limits.observe(search, 2, headers(25), 200, start + 20000)
  assert.ok(limits.exhausted(search, start + 20000))
  assert.ok(!limits.take(search, 3, start + 20000))
})

test('budgets follow the account and X operation, without assuming a fixed limit or reset window', () => {
  const limits = new RateLimits()
  assert.equal(defaultOperation('https://x.com/home', 'following'), 'HomeLatestTimeline')
  assert.equal(defaultOperation('https://x.com/home'), 'HomeTimeline')
  assert.equal(
    timelineOperation('/i/api/graphql/abc/SearchTimeline'),
    defaultOperation('https://x.com/search?q=a&f=live'),
  )
  assert.equal(
    timelineOperation('/i/api/graphql/xyz/ListLatestTweetsTimeline'),
    defaultOperation('https://x.com/i/lists/123'),
  )
  limits.observe(search, 1, headers(27), 200, start)
  const { factor } = limits.pace(search, demand, start)
  assert.ok(Math.abs(factor - 1.5) < 1e-10)
  assert.equal(limits.pace('other/SearchTimeline', demand, start).factor, 1)
  assert.equal(limits.pace('account/ListLatestTweetsTimeline', demand, start).factor, 1)
  assert.equal(limits.pace(search, () => 1 / 120, start).factor, 1)
  limits.observe(search, 1, headers(90, 500, 100), 200, start)
  assert.equal(limits.pace(search, demand, start).factor, 1)
})
test('sidebar reports actual account limits, excluding expired or unknown operations', () => {
  const limits = new RateLimits()
  assert.equal(timelineOperation('/i/api/2/notifications/all.json'), 'NotificationsAll')
  assert.equal(timelineOperation('/i/api/2/notifications/mentions.json'), 'NotificationsMentions')
  limits.observe(search, 1, {}, 200, start)
  assert.deepEqual(limits.readings(start), [])
  limits.observe(search, 1, headers(43), 200, start)
  limits.observe('other/SearchTimeline', 2, headers(0, 60, 75), 200, start)
  const current = limits.readings(start)
  assert.deepEqual(
    current.map((r) => [r.profile, r.operation, r.remaining, r.limit]),
    [
      ['account', 'SearchTimeline', 43, 50],
      ['other', 'SearchTimeline', 0, 75],
    ],
  )
  limits.setReservePercent(100)
  assert.deepEqual(limits.readings(start + 60000), [current[0]])
  assert.deepEqual(limits.readings(start + 120000), [])
})
test('the countdown starts at first observation, then at the previous reset even if a response is late', () => {
  const limits = new RateLimits()
  limits.observe(search, 1, headers(32), 200, start)
  limits.observe(search, 1, headers(31), 200, start + 20000)
  assert.equal(limits.readings(start + 20000)[0].windowStart, start)
  limits.observe(search, 1, headers(49, 240), 200, start + 122000)
  assert.equal(limits.readings(start + 122000)[0].windowStart, start + 120000)
  limits.observe(search, 1, headers(48, 240), 200, start + 150000)
  assert.equal(limits.readings(start + 150000)[0].windowStart, start + 120000)
})
test('sidebar uses the same rounded reserve as the refresh budget, even below the reserve', () => {
  assert.deepEqual(rateBudget(5, 4, 50), { reserved: 3, capacity: 2, available: 1 })
  assert.deepEqual(rateBudget(5, 2, 50), { reserved: 3, capacity: 2, available: 0 })
  assert.deepEqual(rateBudget(5, 4, 100), { reserved: 5, capacity: 0, available: 0 })
  assert.deepEqual(rateBudget(5, 4, 0), { reserved: 0, capacity: 5, available: 4 })
})
test('reserve changes use the full limit, round up and keep outstanding requests counted', () => {
  const limits = new RateLimits()
  limits.observe(search, 1, headers(4, 120, 5), 200, start)
  const pace = () => limits.pace(search, demand, start)
  assert.equal(pace().factor, 3)
  assert.ok(limits.take(search, 1, start))
  limits.setReservePercent(20)
  assert.equal(pace().factor, 1)
  assert.ok(limits.take(search, 2, start))
  limits.setReservePercent(40)
  assert.equal(pace().factor, 1.5)
  assert.ok(!limits.take(search, 3, start))
  limits.setReservePercent(80)
  assert.equal(pace().wait, 120)
  limits.setReservePercent(100)
  assert.ok(!limits.take(search, 3, start + 121000))
  assert.ok(!limits.take('unknown', 4, start))
  limits.setReservePercent(0)
  assert.ok(limits.take(search, 3, start))
  limits.observe(search, 3, headers(0, 120, 5), 200, start)
  assert.ok(!limits.take(search, 4, start))
})
test('pacing scales actual sends as well as countdowns and leaves the configured ratio intact', () => {
  const a = new RefreshClock(),
    b = new RefreshClock()
  const sent = []
  for (let i = 1; i <= 180; i++) {
    for (const [clock, period] of [
      [a, 60],
      [b, 120],
    ]) {
      clock.start(period, true, start + i * 1000)
      const { run, timer } = clock.update(1.5, 0, false, () => true)
      assert.equal(timer.interval, period * 1.5)
      if (run) {
        sent.push([period, i])
        clock.complete(start + i * 1000)
      }
    }
  }
  assert.deepEqual(sent, [
    [60, 90],
    [60, 180],
    [120, 180],
  ])
})
test('pauses count down to five seconds of the effective interval, preserving shorter remainders', () => {
  const clock = new RefreshClock()
  let permissions = 0
  const tick = (s, active, wait = 0) => {
    clock.start(10, active, start + s * 1000)
    return clock.update(1.5, wait, false, () => {
      permissions++
      return true
    })
  }
  for (let s = 1; s <= 21; s++) {
    const { timer } = tick(s, false)
    assert.equal(timer.remaining, Math.max(5, 15 - s))
    assert.ok(timer.paused)
  }
  assert.equal(tick(22, true, 12).timer.remaining, 5)
  assert.equal(tick(24, true).timer.remaining, 3)
  clock.pause()
  assert.equal(tick(29, false).timer.remaining, 3)
  assert.equal(tick(31, true).timer.remaining, 1)
  assert.equal(permissions, 0)
  assert.ok(tick(32, true).run)
  assert.equal(permissions, 1)
})

test('a closed column keeps its paced deadline through repeated restores and the last five seconds', () => {
  const clock = new RefreshClock()
  clock.start(10, true, start + 1000)
  assert.equal(clock.update(1.5, 0, false, () => true).timer.remaining, 14)
  const due = start + 15000
  assert.equal(clock.park(10, start + 1800), due)
  assert.equal(clock.demand, 0)
  assert.equal(clock.resume(start + 11200).remaining, 4)
  clock.start(10, true, start + 11700)
  assert.equal(clock.update(1.5, 0, false, () => true).timer.remaining, 4)
  assert.equal(clock.park(10, start + 11900), due)
  assert.equal(clock.resume(due), undefined)
})

test('closing before the first tick, while rate limited, or at zero never schedules a refresh', () => {
  const clock = new RefreshClock()
  assert.equal(clock.park(0, start), 0)
  assert.equal(clock.park(60, start), start + 60000)
  assert.equal(clock.resume(start + 12000).remaining, 48)
  clock.start(60, true, start + 13000)
  clock.update(1, 90, false, () => assert.fail('rate limited'))
  assert.equal(clock.park(60, start + 13000), start + 103000)
  assert.equal(clock.resume(start + 73000).wait, 30)
  clock.start(60, true, start + 103000)
  assert.ok(clock.update(1, 0, true, () => true).run)
  assert.equal(clock.park(60, start + 103000), 0)
})

test('a slow refresh holds at zero, blocks duplicate requests, then waits the full interval after display', () => {
  const clock = new RefreshClock()
  let requests = 0
  const tick = (seconds, notice = false) => {
    clock.start(5, true, start + seconds * 1000)
    return clock.update(1, 0, notice, () => {
      requests++
      return true
    })
  }
  tick(1)
  const first = tick(5)
  assert.equal(first.run, true)
  assert.equal(first.timer.remaining, 0)
  assert.equal(first.timer.refreshing, true)
  assert.equal(tick(20, true).timer.remaining, 0)
  assert.equal(requests, 1)
  assert.equal(clock.complete(start + 22000).remaining, 5)
  assert.equal(tick(23).timer.remaining, 4)
  assert.equal(tick(26).run, false)
  assert.equal(tick(27).run, true)
  assert.equal(requests, 2)
})
test('no double spending, stale responses cannot reopen a depleted window and reset is staggered', () => {
  const limits = new RateLimits()
  limits.observe(search, 8, headers(26), 200, start)
  assert.ok(limits.take(search, 1, start))
  assert.ok(!limits.take(search, 2, start))
  limits.observe(search, 1, headers(25), 200, start + 500)
  limits.observe(search, 2, headers(29), 200, start + 800)
  assert.equal(limits.pace(search, demand, start + 1000).wait, 119)
  assert.ok(!limits.take(search, 3, start + 1000))
  const reset = start + 120000
  assert.ok(limits.take(search, 3, reset))
  assert.ok(!limits.take(search, 4, reset))
  limits.observe(search, 3, headers(45, 320), 200, reset + 100)
  assert.ok(!limits.take(search, 4, reset + 100))
  assert.ok(limits.take(search, 4, reset + 1000))
})
test('unusable or expired headers do not throttle, 429 with a reset blocks until recovery', () => {
  const limits = new RateLimits()
  for (const sample of [{}, headers(60), headers(-1), headers(0, -1), headers('bad'), headers(0, 12, 0)]) {
    limits.observe(search, 1, sample, 200, start)
    assert.deepEqual(limits.pace(search, demand, start), { factor: 1, wait: 0 })
  }
  limits.observe(search, 1, headers(44), 429, start)
  assert.ok(!limits.take(search, 1, start))
  assert.equal(limits.pace(search, demand, start + 10000).wait, 110)
  limits.forget('account')
  assert.ok(limits.take(search, 1, start + 11000))
})

test('page-only monitoring backs off on a headerless 429 and isolates each account and operation', () => {
  const limits = new RateLimits()
  const observe = (status, now, extra = {}) =>
    limits.observePage(search, 1, { operation: 'SearchTimeline', status, ...extra }, now)
  assert.equal(observe(429, start, { operation: 'HomeTimeline' }), false)
  assert.ok(observe(429, start))
  assert.equal(limits.pace(search, demand, start).wait, 60)
  assert.equal(limits.take(search, 2, start + 10), false)
  assert.equal(limits.take('other/SearchTimeline', 2, start + 10), true)
  assert.equal(limits.take('account/HomeTimeline', 2, start + 10), true)
  assert.ok(limits.take(search, 1, start + 60000))
  observe(429, start + 60000)
  assert.equal(limits.pace(search, demand, start + 60000).wait, 120)
  observe(200, start + 180000)
  observe(429, start + 181000)
  assert.equal(limits.pace(search, demand, start + 181000).wait, 60)
  limits.forget('account')
  assert.ok(limits.take(search, 1, start + 182000))
})
test('page observations cannot grant capacity during a known native pause', () => {
  const limits = new RateLimits()
  limits.observe(search, 1, headers(0), 200, start)
  limits.observePage(
    search,
    1,
    { operation: 'SearchTimeline', status: 200, limit: 50, remaining: 50, reset: start + 130000 },
    start + 1000,
  )
  assert.equal(limits.take(search, 1, start + 1000), false)
  assert.equal(limits.readings(start + 1000)[0].remaining, 0)
})

test('a visible reset without a quota pauses refresh until its timestamp', () => {
  const limits = new RateLimits()
  limits.observePage(search, 1, { operation: 'SearchTimeline', status: 429, reset: start + 97000 }, start)
  assert.equal(limits.pace(search, demand, start).wait, 97)
  assert.equal(limits.take(search, 1, start + 96999), false)
  assert.equal(limits.take(search, 1, start + 97000), true)
})
