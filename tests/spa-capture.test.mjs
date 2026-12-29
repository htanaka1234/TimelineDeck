import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { observe } from './spa/capture.mjs'

function page() {
  class XMLHttpRequest extends EventTarget {
    open() {}
    send() {
      this.dispatchEvent(new Event('load'))
    }
  }
  const window = { XMLHttpRequest, location: new URL('https://x.com/home'), URL }
  window.top = window.window = window
  runInNewContext('(' + observe.toString() + ')(["HomeTimeline"])', window)
  return window
}

const endpoint = '/i/api/graphql/q/HomeTimeline'
function request(window, url, payload, status = 200) {
  const xhr = new window.XMLHttpRequest()
  xhr.open('POST', url)
  xhr.status = status
  xhr.responseText = JSON.stringify(payload)
  xhr.send(
    JSON.stringify({ variables: { count: 12, seenTweetIds: ['private'], private: true, constructor: 'bad' } }),
  )
  return JSON.parse(JSON.stringify(window.__spaRead()))
}

test('only known timeline fields and types leave the page', () => {
  const window = page()
  const payload = {
    data: {
      home: {
        instructions: [{ entries: [{ content: { cursorType: 'Top', value: 'private' } }] }],
        private: 'private',
        654321: true,
      },
    },
  }
  assert.deepEqual(request(window, 'https://example.org' + endpoint, payload), {})
  assert.deepEqual(request(window, '/i/api/graphql/q/CreateTweet', payload), {})
  const read = request(window, endpoint, payload)
  assert.equal(read.name, 'HomeTimeline')
  assert.deepEqual(read.operation.variables, { count: 'number', seenTweetIds: 'array' })
  assert.equal(read.operation.response['data.home.instructions[].entries[].content.cursorType'], 'string')
  assert.equal(read.operation.response['data.home.instructions[].entries[].content.value'], 'string')
  assert.doesNotMatch(JSON.stringify(read), /private|654321|constructor|Top/)
})

test('a login challenge cannot be mistaken for an observed operation', () => {
  assert.deepEqual(request(page(), endpoint, {}, 401), { auth: true })
  assert.deepEqual(request(page(), endpoint, { data: {}, errors: [{ code: 326 }] }), { auth: true })
})
