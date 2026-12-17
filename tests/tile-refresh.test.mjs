import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { TileRefresh } from '@timelinedeck/core/tile-refresh'

// A tile whose host records what the refresh asks of the page and the view.
function tile({ operation = 'HomeTimeline', can = true, quirks = {}, image = 'data:image/png;base64,AA==' } = {}) {
  const calls = []
  const port = {
    quirks: { unthrottleBeforeCheck: false, alwaysUncoverGuest: false, ...quirks },
    can,
    alive: () => true,
    canRefresh: () => port.can,
    operation: () => operation,
    send: (command) => calls.push(command),
    wheel: (deltaY) => calls.push('wheel ' + deltaY),
    viewHeight: () => 1000,
    capture: async () => image,
    showStill: () => calls.push('still'),
    setThrottling: (on) => calls.push('throttle ' + on),
    position: () => calls.push('position'),
    recover: () => calls.push('recover'),
    skipped: () => calls.push('skipped'),
    uncovered: () => calls.push('uncovered'),
  }
  return { refresh: new TileRefresh(port), calls, port }
}

test.beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
test.afterEach(() => mock.timers.reset())

test('an image-covered wheel refresh waits for the timeline response before it settles and uncovers', async () => {
  const { refresh, calls } = tile()
  refresh.start('capture', 'image')
  await new Promise(setImmediate)
  assert.equal(refresh.showsStill, false)
  refresh.stillReady()
  refresh.begin()
  assert.equal(refresh.showsStill, true)
  refresh.requestStarted(6)
  assert.equal(refresh.phase, 'down')
  mock.timers.tick(1800)
  refresh.requestStarted(7)
  mock.timers.tick(17000)
  refresh.requestCompleted(8)
  assert.equal(refresh.phase, 'waiting')
  refresh.requestCompleted(7)
  mock.timers.tick(4000)
  assert.deepEqual(calls, [
    'still',
    'wheel-check',
    'throttle false',
    'position',
    'wheel -1080',
    'wheel 1250',
    'refresh-settle',
    'uncovered',
  ])
  assert.equal(refresh.active, false)
})

test('a DOM-covered Home refresh falls back to the wheel and reports a quiet finish without a request', () => {
  const { refresh, calls } = tile()
  refresh.start('home', 'dom')
  refresh.begin()
  mock.timers.tick(1200)
  mock.timers.tick(1800)
  mock.timers.tick(2400)
  mock.timers.tick(4000)
  assert.deepEqual(calls, [
    'dom-refresh-check',
    'throttle false',
    'position',
    'activate-home',
    'wheel -1080',
    'wheel 1250',
    'refresh-quiet',
    'refresh-uncover',
    'uncovered',
  ])
})

test('the new-post banner settles after a short wait when no request starts', () => {
  const { refresh, calls } = tile()
  refresh.start('notice', 'dom')
  refresh.begin()
  mock.timers.tick(650)
  refresh.filtering()
  mock.timers.tick(3999)
  assert.equal(calls.at(-1), 'refresh-settle')
  refresh.filtering()
  mock.timers.tick(3999)
  assert.equal(calls.at(-1), 'refresh-settle')
  mock.timers.tick(1)
  assert.deepEqual(calls.slice(-2), ['refresh-uncover', 'uncovered'])
})

test('user input cancels a refresh and the cover comes off after a short delay', () => {
  const { refresh, calls } = tile()
  refresh.start('capture', 'dom')
  refresh.stop()
  refresh.stop()
  mock.timers.tick(1200)
  assert.deepEqual(calls, ['dom-wheel-check', 'refresh-cancel', 'refresh-uncover', 'uncovered'])
})

test('a tile that stops answering the check is cancelled after five seconds', () => {
  const { refresh, calls } = tile()
  refresh.start('capture', 'dom')
  mock.timers.tick(5000)
  assert.equal(calls.at(-1), 'refresh-cancel')
})

test('a tile the host cannot refresh only lets its clock continue', () => {
  const { refresh, calls } = tile({ can: false })
  refresh.start('capture', 'image')
  refresh.uncover()
  assert.deepEqual(calls, ['skipped', 'skipped'])
  assert.equal(refresh.active, false)
})

test('a tile that turns hidden during the gesture is cancelled instead of scrolled', () => {
  const { refresh, calls, port } = tile()
  refresh.start('capture', 'dom')
  port.can = false
  refresh.begin()
  assert.deepEqual(calls, ['dom-wheel-check', 'refresh-cancel'])
})

test('a search column that misses two updates is reloaded instead of scrolled again', () => {
  const { refresh, calls } = tile({ operation: 'SearchTimeline' })
  refresh.start('short', 'image')
  refresh.start('short', 'image')
  assert.equal(refresh.missedUpdates, 2)
  refresh.start('capture', 'image')
  assert.deepEqual(calls, ['skipped', 'skipped', 'recover'])
  assert.equal(refresh.missedUpdates, 0)
})

test('a timeline request resets missed updates, and a cancelled wheel does not count as missed', () => {
  const { refresh } = tile({ operation: 'ListLatestTweetsTimeline' })
  refresh.start('capture', 'dom')
  refresh.begin()
  assert.equal(refresh.missedUpdates, 1)
  refresh.stop()
  assert.equal(refresh.missedUpdates, 0)
  mock.timers.tick(1200)
  refresh.start('tab', 'dom')
  refresh.begin()
  refresh.requestStarted(3)
  assert.equal(refresh.missedUpdates, 0)
})

test('macOS hosts lift throttling before the check and always clear the guest cover', async () => {
  const { refresh, calls } = tile({ quirks: { unthrottleBeforeCheck: true, alwaysUncoverGuest: true } })
  refresh.start('capture', 'image')
  await new Promise(setImmediate)
  refresh.abort()
  assert.deepEqual(calls, ['throttle false', 'still', 'refresh-uncover', 'uncovered'])
})

test('an empty or failed capture removes the cover', async () => {
  for (const capture of [async () => null, async () => Promise.reject(Error('gone'))]) {
    const { refresh, calls, port } = tile()
    port.capture = capture
    refresh.start('capture', 'image')
    await new Promise(setImmediate)
    assert.deepEqual(calls, ['uncovered'])
  }
})
