import test from 'node:test'
import assert from 'node:assert/strict'
import { id, initialState, register } from '@timelinedeck/core/model'
import { applyChange, planLink } from '@timelinedeck/core/workspace'
import { postMenu } from '../apps/lite/links.mjs'

test('Air offers the selected text, canonical post, link and image at the same destinations', () => {
  const state = initialState()
  const tile = state.decks[0].columns[0].id
  const menu = postMenu(
    state,
    state.active,
    tile,
    {
      text: 'A & B',
      body: 'base',
      post: 'https://twitter.com/A/status/13/photo/1?tracking=1',
      link: 'https://example.net',
      image: 'https://example.net/image',
    },
    true,
  )
  assert.deepEqual(
    menu.items.map((item) => item.label),
    ['Copy', 'Copy post text', 'Search X'],
  )
  assert.deepEqual(
    menu.opening.map((item) => item.url),
    [
      'https://www.google.com/search?q=A+%26+B',
      'https://x.com/A/status/13',
      'https://example.net/',
      'https://example.net/image',
    ],
  )
  assert.deepEqual(
    menu.destinations.map((item) => item.label),
    ['Browser tile', 'New tile'],
  )
  assert.deepEqual(menu.preferred, { type: 'preferred' })
  assert.deepEqual(
    menu.opening.map((item) => [item.label, item.where]),
    [
      ['Search the web', 'Search the web in'],
      ['Open post', 'Open post in'],
      ['Open link', 'Open link in'],
      ['Open image', 'Open image in'],
    ],
  )
  assert.equal(
    postMenu(state, state.active, tile, {
      text: '  ',
      body: 'a'.repeat(65537),
      image: 'data:,a',
      author: '@user',
      post: 'https://example.net/a/status/1',
      link: 'https://user:pass@example.net/',
    }),
    null,
  )
})

test('Air recognises X authors without mistaking a generic permalink or a Web link for a handle', () => {
  const state = initialState()
  const menu = (target) => postMenu(state, state.active, '', target, true)
  assert.equal(menu({ post: 'https://x.com/one/status/15' }).items[0].search, '@one')
  assert.deepEqual(menu({ post: 'https://x.com/i/web/status/15' }).items, [])
  const web = menu({ link: 'https://x.com/one/status/15' })
  assert.deepEqual(web.items, [])
  assert.deepEqual(web.opening, [
    { label: 'Open link', where: 'Open link in', url: 'https://x.com/one/status/15' },
  ])
})

test('Air menu uses the source account, deck primary and explicit destinations', () => {
  const a = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const b = { ...a, id: id(), handle: 'two' }
  let state = register(register(initialState(), a), b)
  const deck = state.active
  const other = id()
  const url = 'https://x.com/one/status/12'
  state = applyChange(state, deck, { type: 'create-deck', id: other, title: 'A&B' })
  state = applyChange(state, deck, { type: 'preferences', patch: { preferredBrowser: 'web' } })
  const source = planLink(state, deck, url, b.id)
  state = applyChange(state, deck, source.change)
  const menu = postMenu(state, deck, source.tile, { body: 'test', text: 'test', author: 'one' }, false)
  assert.equal(menu.items.at(-1).search, '@one')
  assert.deepEqual(
    menu.destinations.map((item) => item.label),
    ['外部ブラウザ', '新しいタイル', 'A&&B'],
  )
  const plan = (destination) => planLink(state, deck, url, undefined, destination)
  const reuse = plan(menu.preferred)
  const [browser, adjacent, moved] = menu.destinations.map(({ destination }) => plan(destination))
  assert.equal(browser.profile, a.id)
  assert.equal(reuse.tile, source.tile)
  assert.equal(adjacent.change.after, source.tile)
  assert.equal(moved.deck, other)
  assert.equal(moved.change.column.profile, b.id)
})
