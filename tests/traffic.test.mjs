import assert from 'node:assert/strict'
import test from 'node:test'
import {
  adoptsOperation,
  countsForColumn,
  holdsTimelineRequest,
  timelineRequest,
} from '@timelinedeck/core/traffic'

const graphql = (name) => 'https://x.com/i/api/graphql/abc/' + name

test('only timeline reads are watched, never writes or sign-in', () => {
  assert.deepEqual(timelineRequest(graphql('HomeTimeline'), 'POST'), { operation: 'HomeTimeline', detail: false })
  assert.deepEqual(timelineRequest(graphql('TweetDetail'), 'GET'), { operation: undefined, detail: true })
  assert.deepEqual(timelineRequest('https://x.com/i/api/2/timeline/home.json', 'GET'), {
    operation: undefined,
    detail: false,
  })
  assert.equal(timelineRequest(graphql('CreateTweet'), 'POST'), undefined)
  assert.equal(timelineRequest(graphql('HomeTimeline'), 'DELETE'), undefined)
  assert.equal(timelineRequest('https://api.x.com/1.1/onboarding/task.json', 'POST'), undefined)
})

test('the same path on another site or over plain HTTP is not X traffic', () => {
  assert.deepEqual(timelineRequest('https://api.twitter.com/graphql/abc/UserTweets', 'GET'), {
    operation: 'UserTweets',
    detail: false,
  })
  for (const url of [
    'https://example.com/i/api/graphql/abc/HomeTimeline',
    'https://notx.com/i/api/graphql/abc/HomeTimeline',
    'https://x.com.example.com/i/api/graphql/abc/HomeTimeline',
    'http://x.com/i/api/graphql/abc/HomeTimeline',
    'https://example.com/i/api/2/timeline/home.json',
    'not a url',
  ])
    assert.equal(timelineRequest(url, 'GET'), undefined, url)
})

test('a Home column counts either Home timeline, other columns only their own operation', () => {
  const home = 'https://x.com/home'
  const list = 'https://x.com/i/lists/123'
  const profile = 'https://x.com/someone'
  assert.equal(countsForColumn(home, 'HomeTimeline', 'HomeLatestTimeline'), true)
  assert.equal(countsForColumn(list, 'ListLatestTweetsTimeline', 'HomeTimeline'), false)
  assert.equal(countsForColumn(profile, 'UserTweets', 'UserTweets'), true)
  assert.equal(adoptsOperation(home, 'HomeLatestTimeline'), true)
  assert.equal(adoptsOperation(list, 'UserTweets'), false)
  assert.equal(adoptsOperation(profile, 'UserTweets'), true)
})

test('timeline reads wait while paused, idle or reading a post, except a quoted video player', () => {
  const tile = { paused: false, idle: false, column: true, viewer: false, expanded: false, quoteVideo: false }
  const read = { operation: 'HomeTimeline', detail: false }
  const detail = { detail: true }
  assert.equal(holdsTimelineRequest(tile, read), false)
  assert.equal(holdsTimelineRequest({ ...tile, paused: true }, read), true)
  assert.equal(holdsTimelineRequest({ ...tile, idle: true }, read), true)
  assert.equal(holdsTimelineRequest({ ...tile, idle: true, column: false }, read), false)
  assert.equal(holdsTimelineRequest({ ...tile, expanded: true }, read), true)
  assert.equal(holdsTimelineRequest({ ...tile, viewer: true }, detail), true)
  assert.equal(holdsTimelineRequest({ ...tile, viewer: true, quoteVideo: true }, detail), false)
  assert.equal(holdsTimelineRequest({ ...tile, viewer: true, quoteVideo: true }, read), true)
})
