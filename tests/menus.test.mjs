import test from 'node:test'
import assert from 'node:assert/strict'
import { menuGroups, photoUrl, postMenu } from '@timelinedeck/core/menus'
import { id, initialState, register } from '@timelinedeck/core/model'
import { applyChange, planLink } from '@timelinedeck/core/workspace'
import { postMenu as airMenu } from '../apps/lite/links.mjs'

const labels = (items) => items.map((item) => item.label ?? '')
const find = (items, label) => items.find((item) => item.label === label)

test('the menu puts common actions first, then copying, then the author', () => {
  const state = initialState()
  const tile = state.decks[0].columns[0].id
  const target = {
    text: 'A & B',
    body: 'base',
    post: 'https://twitter.com/A/status/13/photo/1?tracking=1',
    link: 'https://example.net',
    image: 'https://pbs.twimg.com/media/abc?format=webp&name=small',
  }
  const menu = postMenu(state, state.active, tile, target, true)
  assert.deepEqual(labels(menu), [
    ...['Copy', 'Search X', 'Search the web', 'Add search tile', 'Add to blocked words…', ''],
    ...['Open post', 'Open link', 'Open image', 'Open in', ''],
    ...['Copy post link', 'Copy post text', 'Copy link', 'Copy image', 'Save image…', 'Copy image link', ''],
    ...['Search posts from @A', 'Open @A in a tile'],
  ])
  const where = find(menu, 'Open in').items
  assert.deepEqual(labels(where), ['Web search', 'Post', 'Link', 'Image'])
  assert.deepEqual(labels(where[1].items), ['Web tile', 'New Web tile beside this'])
  assert.equal(find(menu, 'Search the web').action.url, 'https://www.google.com/search?q=A+%26+B')
  assert.deepEqual(find(menu, 'Open post').action, {
    type: 'open',
    url: 'https://x.com/A/status/13',
    destination: { type: 'preferred' },
  })
  assert.equal(find(menu, 'Save image…').action.url, 'https://pbs.twimg.com/media/abc?format=jpg&name=orig')
  assert.deepEqual(find(menu, 'Search posts from @A').action, { type: 'search', query: 'from:A' })
  assert.deepEqual(airMenu(state, state.active, tile, target, true), menu)
})

test('the menu leaves out unsafe links, oversized text and repeated destinations', () => {
  const state = initialState()
  const menu = (target, page) => postMenu(state, state.active, '', target, true, page)
  const unsafe = {
    text: '  ',
    body: 'a'.repeat(65537),
    image: 'data:,a',
    author: '@user',
    post: 'https://example.net/a/status/1',
    link: 'https://user:pass@example.net/',
  }
  assert.deepEqual(menu(unsafe), [])
  assert.equal(airMenu(state, state.active, '', unsafe, true), null)
  // The text under the pointer is the whole post, not a selection.
  const post = 'https://x.com/one/status/15'
  const plain = labels(menu({ post, link: post + '/photo/1', text: 'body', body: 'body' }))
  assert.ok(!plain.includes('Copy') && !plain.includes('Open link'))
  assert.ok(plain.includes('Search posts from @one'))
  assert.ok(!labels(menu({ post: 'https://x.com/i/web/status/15' })).some((label) => label.includes('@')))
  // A single target needs no extra level. Other sites' images are not downloaded from X's session.
  const link = menu({ link: post })
  assert.deepEqual(labels(link), ['Open link', 'Open in', '', 'Copy link'])
  assert.deepEqual(labels(link[1].items), ['Web tile', 'New Web tile beside this'])
  assert.ok(!labels(menu({ image: 'https://example.net/a.png' })).includes('Copy image'))
  assert.ok(!labels(menu({ text: 'a'.repeat(201) })).includes('Add to blocked words…'))
})

test('a browser tile offers navigation only on an empty part of the page', () => {
  const state = initialState()
  const page = { url: 'https://example.net/a', back: false }
  const menu = (target) => postMenu(state, state.active, '', target, true, page)
  assert.deepEqual(labels(menu({})), ['Back', 'Reload', '', 'Copy page link', 'Open in external browser'])
  assert.equal(menu({})[0].enabled, false)
  assert.ok(!labels(menu({ link: 'https://example.net/b' })).includes('Reload'))
  assert.ok(labels(menu({ image: 'https://example.net/a.png' })).includes('Copy image'))
})

test('menu destinations use the source account, deck primary and explicit decks', () => {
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
  const menu = postMenu(state, deck, source.tile, { post: url }, false)
  const where = find(menu, '別の場所で開く').items
  assert.deepEqual(labels(where), ['外部ブラウザ', '隣に新しいWebタイル', '', 'A&&B'])
  const plan = (item) => planLink(state, deck, url, undefined, item.action.destination)
  const [browser, adjacent, , moved] = where.map((item) => item.action && plan(item))
  assert.equal(browser.profile, a.id)
  assert.equal(plan(find(menu, 'ポストを開く')).tile, source.tile)
  assert.equal(adjacent.change.after, source.tile)
  assert.equal(moved.deck, other)
  assert.equal(moved.change.column.profile, b.id)
})

test('separators appear only between groups, and only X photos change size', () => {
  const item = { label: 'a' }
  assert.deepEqual(menuGroups([], [item], [], [item]), [item, {}, item])
  assert.deepEqual(menuGroups([], []), [])
  for (const url of ['https://example.net/media/a?format=webp', 'https://pbs.twimg.com/profile_images/1/a.jpg'])
    assert.equal(photoUrl(url), url)
})
