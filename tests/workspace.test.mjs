import { clearOverride, setOverrides, overridesOf } from '@timelinedeck/core/inheritance'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  browserFor,
  columnDisplay,
  defaults,
  id,
  initialState,
  makeColumn,
  makeWebTile,
  queryUrl,
  register,
  searchesFor,
  validState,
  webAddress,
} from '@timelinedeck/core/model'
import {
  accountTileOverrides,
  applyChange,
  deckOptions,
  effectiveLinkPriority,
  minimumWidth,
  nextLinkPriority,
  planLink,
  transferTile,
} from '@timelinedeck/core/workspace'

test('detaching the only tile replaces the deck and makes the tile account primary', () => {
  const a = { name: 'A', handle: 'one', badge: 'A', color: '#3388cc', id: id() }
  const b = { ...a, id: id(), handle: 'two' }
  const state = register(register(initialState(), b), a)
  const tile = makeColumn(a, 'home', defaults)
  state.decks[0].columns = [tile]
  const target = id()
  const next = transferTile(state, state.active, tile.id, { type: 'new', id: target, title: 'Home' })
  assert.ok(validState(next))
  assert.equal(next.active, target)
  assert.equal(next.decks.length, 1)
  assert.equal(next.decks[0].primary, a.id)
  assert.equal(next.primary, b.id)
  assert.equal(deckOptions(next.decks[0]).pinSidebar, true)
  assert.equal(next.decks[0].columns[0].profile, a.id)
  assert.equal(next.decks[0].columns[0].id, tile.id)
  const empty = applyChange(next, target, { type: 'remove-column', id: tile.id })
  assert.equal(empty.decks.length, 1)
  assert.deepEqual(empty.decks[0].columns, [])
  assert.ok(validState(empty))
})

test('detaching an unassigned browser tile inherits the source deck primary', () => {
  const a = { name: 'A', handle: 'one', badge: 'A', color: '#3388cc', id: id() }
  const b = { ...a, id: id(), handle: 'two' }
  const state = register(register(initialState(), a), b)
  const tile = makeWebTile(400)
  state.decks[0].primary = b.id
  state.decks[0].columns = [tile]
  const next = transferTile(state, state.active, tile.id, { type: 'new', id: id(), title: 'Browser' })
  assert.ok(validState(next))
  assert.equal(next.decks[0].primary, b.id)
  assert.equal(next.decks[0].columns[0].profile, '')
})

test('detaching a demo tile keeps the new deck without a primary account', () => {
  const state = initialState()
  const tile = state.decks[0].columns[0]
  const target = id()
  const next = transferTile(state, state.active, tile.id, { type: 'new', id: target, title: 'Demo' })
  assert.ok(validState(next))
  assert.equal(next.active, target)
  assert.equal(next.decks.at(-1).primary, '')
})

test('moving out of a stack repairs both decks and stale drops never lose or duplicate a tile', () => {
  const state = initialState()
  const source = state.active
  const [first, second] = state.decks[0].columns
  const stacked = applyChange(state, source, {
    type: 'place-tile',
    id: second.id,
    drop: { target: first.id, side: 'below' },
  })
  const destination = { type: 'deck', id: id() }
  assert.deepEqual(transferTile(stacked, source, first.id, destination), stacked)
  const ready = applyChange(stacked, source, { type: 'create-deck', id: destination.id, title: 'Work' })
  const moved = transferTile(ready, source, first.id, destination)
  assert.ok(validState(moved))
  assert.equal(moved.decks[0].columns[0].id, second.id)
  assert.equal(moved.decks[0].columns[0].stack, undefined)
  assert.equal(moved.decks[1].columns[0].stack, undefined)
  assert.equal(moved.decks[1].columns[0].id, first.id)
  assert.deepEqual(transferTile(moved, source, first.id, destination), moved)
  const closed = applyChange(moved, destination.id, { type: 'remove-column', id: first.id })
  assert.deepEqual(closed.decks, [moved.decks[0]])
  assert.equal(closed.active, source)
})

test('a cross-deck drop inserts at a stack seam and rejects a missing anchor', () => {
  const state = initialState()
  const [top, bottom, right, tile] = state.decks[0].columns
  state.decks[0].columns = [top, bottom, right]
  const source = id()
  state.decks.push({ id: source, title: 'Source', primary: '', columns: [{ ...tile, width: 480 }] })
  const ready = applyChange(state, state.active, {
    type: 'place-tile',
    id: bottom.id,
    drop: { target: top.id, side: 'below' },
  })
  const move = (target, side) =>
    transferTile(ready, source, tile.id, {
      type: 'deck',
      id: state.active,
      drop: { target, side },
    })
  assert.deepEqual(move(id(), 'above'), ready)
  const inserted = move(bottom.id, 'above')
  assert.ok(validState(inserted))
  assert.equal(inserted.decks.length, 1)
  assert.deepEqual(
    inserted.decks[0].columns.map((c) => c.id),
    [top.id, tile.id, bottom.id, right.id],
  )
  assert.equal(inserted.decks[0].columns[1].stack, top.id)
  assert.equal(inserted.decks[0].columns[1].width, top.width)
  const beside = move(top.id, 'after')
  assert.deepEqual(
    beside.decks[0].columns.map((c) => c.id),
    [top.id, bottom.id, tile.id, right.id],
  )
  assert.equal(beside.decks[0].columns[2].width, 480)
  assert.ok(validState(beside))
})

test('web links open in the deck link tile, adding one when missing, or at the chosen destination', () => {
  let state = initialState()
  const source = state.active
  const destination = id()
  const url = 'https://example.com/'
  const [above, below, right] = state.decks[0].columns
  const change = (deck, action) => {
    state = applyChange(state, deck, action)
    assert.ok(validState(state))
  }
  change(source, { type: 'create-deck', id: destination, title: 'Work' })
  change(source, { type: 'place-tile', id: below.id, drop: { target: above.id, side: 'below' } })
  assert.deepEqual(planLink(state, source, url, 'author'), { url, profile: 'author' })
  change(source, { type: 'preferences', patch: { preferredBrowser: 'web' } })
  const adjacent = planLink(state, source, url, undefined, { type: 'adjacent', tile: below.id })
  change(adjacent.deck, adjacent.change)
  const last = planLink(state, source, url, undefined, { type: 'deck', id: destination })
  change(last.deck, last.change)
  assert.equal(state.active, source)
  assert.equal(state.decks[1].columns.at(-1).id, last.tile)
  assert.deepEqual(
    state.decks[0].columns.slice(0, 4).map((c) => c.id),
    [above.id, below.id, adjacent.tile, right.id],
  )
  // Neither explicit destination made a link tile, so the next link adds one.
  const newUrl = url + 'next'
  const added = planLink(state, source, newUrl)
  assert.notEqual(added.tile, adjacent.tile)
  change(added.deck, added.change)
  const linkTile = () => state.decks[0].columns.find((c) => c.id === added.tile)
  assert.equal(linkTile().linkPriority, 'deck')
  const reused = planLink(state, source, url)
  assert.equal(reused.tile, added.tile)
  change(reused.deck, reused.change)
  assert.equal(linkTile().url, url)
  assert.equal(planLink(state, source, url, undefined, { type: 'web' }).tile, added.tile)
  const shifted = planLink(state, source, url, 'author', { type: 'preferred', shift: true, tile: below.id })
  assert.notEqual(shifted.tile, added.tile)
  change(source, shifted.change)
  assert.deepEqual(
    state.decks[0].columns.slice(1, 4).map((c) => c.id),
    [below.id, shifted.tile, adjacent.tile],
  )
  assert.equal(shifted.change.column.linkPriority, undefined)
  assert.deepEqual(planLink(state, source, url, 'author', { type: 'external' }), { url, profile: '' })
  assert.equal(planLink(state, source, 'file:///unavailable'), undefined)
})

test('browser links reuse only the source profile’s tile, including across decks', () => {
  const a = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const b = { ...a, id: id(), handle: 'two' }
  let state = register(register(initialState(), a), b)
  const deck = state.active
  const other = id()
  state = applyChange(state, deck, { type: 'create-deck', id: other, title: 'Other' })
  state = applyChange(state, deck, { type: 'preferences', patch: { preferredBrowser: 'web' } })
  const open = (profile, path, destination) => {
    const route = planLink(state, deck, 'https://x.com/user/status/' + path, profile, destination)
    state = applyChange(state, route.deck, route.change)
    assert.ok(validState(state))
    return route.tile
  }
  const independent = open(undefined, 1)
  const first = open(a.id, 2)
  const second = open(b.id, 3)
  assert.deepEqual(
    state.decks[0].columns.map((c) => [c.profile, c.url]),
    [
      ['', 'https://x.com/user/status/1'],
      [a.id, 'https://x.com/user/status/2'],
      [b.id, 'https://x.com/user/status/3'],
    ],
  )
  assert.equal(open(a.id, 4), first)
  const global = open(a.id, 5, { type: 'deck', id: other })
  state = applyChange(state, other, { type: 'link-priority', id: global, level: 'all' })
  assert.equal(open(a.id, 6), global)
  assert.equal(open(b.id, 7, { type: 'web' }), second)
  assert.equal(open(undefined, 8), independent)
  assert.equal(effectiveLinkPriority(state, state.decks[0].columns[2]), 'deck')
  assert.equal(state.decks[1].columns[0].profile, a.id)
  state = applyChange(state, deck, { type: 'remove-profile', id: a.id })
  assert.ok(validState(state))
  assert.deepEqual(
    state.decks.flatMap((d) => d.columns.map((c) => c.id)),
    [independent, second],
  )
})

test('an external preferred browser keeps links even with a link tile', () => {
  let state = initialState()
  const deck = state.active
  assert.notEqual(state.prefs.preferredBrowser, 'web')
  // Asking for a browser tile opens a normal one: it does not take the deck's other links.
  const tile = planLink(state, deck, 'https://example.com/', undefined, { type: 'web' })
  state = applyChange(state, deck, tile.change)
  assert.equal(tile.change.column.linkPriority, undefined)
  assert.deepEqual(planLink(state, deck, 'https://example.com/z', 'p'), {
    url: 'https://example.com/z',
    profile: 'p',
  })
  // Even a deck or all-decks link tile leaves them to the external browser,
  // but takes links the user sends to a browser tile.
  for (const level of ['deck', 'all']) {
    state = applyChange(state, deck, { type: 'link-priority', id: tile.tile, level })
    assert.deepEqual(planLink(state, deck, 'https://example.com/a', 'p'), {
      url: 'https://example.com/a',
      profile: 'p',
    })
    assert.equal(planLink(state, deck, 'https://example.com/a', 'p', { type: 'web' }).tile, tile.tile)
  }
  // Shift still asks for the external browser.
  assert.equal(
    planLink(state, deck, 'https://example.com/b', 'p', { type: 'preferred', shift: true }).tile,
    undefined,
  )
  state = applyChange(state, deck, { type: 'link-priority', id: tile.tile, level: 'normal' })
  assert.deepEqual(planLink(state, deck, 'https://example.com/c', 'p'), {
    url: 'https://example.com/c',
    profile: 'p',
  })
})

test('each link level has one tile: the last one switched keeps it', () => {
  let state = initialState()
  const first = state.active
  const second = id()
  const change = (deck, action) => {
    state = applyChange(state, deck, action)
    assert.ok(validState(state))
  }
  change(first, { type: 'create-deck', id: second, title: 'Work' })
  change(first, { type: 'preferences', patch: { preferredBrowser: 'web' } })
  const web = (deck) => {
    const tile = makeWebTile(300, 'https://example.com/')
    change(deck, { type: 'add-column', column: tile })
    return tile.id
  }
  const [a, b, c, d] = [web(first), web(first), web(second), web(second)]
  const levels = () =>
    Object.fromEntries(
      state.decks.flatMap((deck) =>
        deck.columns.filter((t) => t.kind === 'web').map((t) => [t.id, t.linkPriority ?? 'normal']),
      ),
    )
  const shown = (tile) =>
    effectiveLinkPriority(
      state,
      state.decks.flatMap((deck) => deck.columns).find((t) => t.id === tile),
    )

  change(first, { type: 'link-priority', id: a, level: 'deck' })
  change(first, { type: 'link-priority', id: b, level: 'deck' })
  change(second, { type: 'link-priority', id: c, level: 'deck' })
  assert.deepEqual(levels(), { [a]: 'normal', [b]: 'deck', [c]: 'deck', [d]: 'normal' })
  assert.equal(planLink(state, first, 'https://example.com/x').tile, b)
  assert.equal(planLink(state, second, 'https://example.com/x').tile, c)

  // One tile takes every deck's links, and deck link tiles look normal meanwhile.
  change(first, { type: 'link-priority', id: a, level: 'all' })
  assert.equal(shown(b), 'normal')
  assert.equal(shown(a), 'all')
  const route = planLink(state, second, 'https://example.com/y')
  assert.deepEqual([route.deck, route.tile], [first, a])

  // A newer all-decks tile demotes the older one to its deck's link tile only
  // when that deck has none.
  change(second, { type: 'link-priority', id: d, level: 'all' })
  assert.deepEqual(levels(), { [a]: 'normal', [b]: 'deck', [c]: 'deck', [d]: 'all' })
  change(first, { type: 'link-priority', id: b, level: 'all' })
  assert.deepEqual(levels(), { [a]: 'normal', [b]: 'all', [c]: 'deck', [d]: 'normal' })
  change(second, { type: 'link-priority', id: d, level: 'all' })
  assert.deepEqual(levels(), { [a]: 'normal', [b]: 'deck', [c]: 'deck', [d]: 'all' })
  assert.equal(shown(c), 'normal')

  change(second, { type: 'link-priority', id: d, level: 'normal' })
  assert.equal(shown(c), 'deck')
  assert.equal(nextLinkPriority('normal'), 'deck')
  assert.equal(nextLinkPriority('deck'), 'all')
  assert.equal(nextLinkPriority('all'), 'normal')

  // Plain edits and moved tiles cannot create a second tile at a level.
  change(first, { type: 'edit-column', id: a, patch: { linkPriority: 'deck' } })
  assert.equal(levels()[a], 'normal')
  state = transferTile(state, first, b, { type: 'deck', id: second })
  assert.ok(validState(state))
  assert.equal(levels()[b], 'normal')
  assert.equal(levels()[c], 'deck')
  assert.equal(
    validState({
      ...state,
      decks: [{ ...state.decks[0], columns: [{ ...state.decks[0].columns[0], linkPriority: 'deck' }] }],
    }),
    false,
  )
})

test('an empty browser tile can live alongside demo tiles and survives account registration', () => {
  const state = initialState()
  const tile = makeWebTile(400)
  const added = applyChange(state, state.active, {
    type: 'add-column',
    column: tile,
    below: state.decks[0].columns[0].id,
  })
  const signedIn = register(added, { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' })
  assert.ok(validState(signedIn))
  assert.equal(signedIn.decks[0].columns[0].id, tile.id)
  assert.equal(webAddress('example.com/docs'), 'https://example.com/docs')
  assert.equal(webAddress('javascript:alert(1)'), undefined)
})

test('renaming and moving a deck keep its identity, deleting it selects a survivor and protects the last deck', () => {
  let state = initialState()
  const first = state.active
  const second = id()
  const edit = (change) => {
    state = applyChange(state, state.active, change)
    assert.ok(validState(state))
  }
  edit({ type: 'create-deck', id: second, title: 'second' })
  edit({ type: 'rename-deck', id: second, title: '仕事' })
  edit({ type: 'move-deck', id: second, to: 0 })
  assert.equal(state.active, first)
  assert.deepEqual(
    state.decks.map((d) => [d.id, d.title]),
    [
      [second, '仕事'],
      [first, ''],
    ],
  )
  edit({ type: 'remove-deck', id: first })
  assert.equal(state.active, second)
  assert.throws(() => edit({ type: 'remove-deck', id: second }), /last deck/)
})

test('posting in another window remembers its author on the originating deck unless reset is enabled', () => {
  const a = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const b = { ...a, id: id(), handle: 'two' }
  let state = register(register(initialState(), a), b)
  const deck = id()
  state = applyChange(state, state.active, { type: 'create-deck', id: deck, title: 'second' })
  const posted = { type: 'posted', deck, primary: a.id, profile: b.id }
  state = applyChange(state, state.active, posted)
  assert.deepEqual(
    state.decks.map((d) => d.lastPoster),
    [undefined, b.id],
  )
  state = applyChange(state, state.active, { type: 'preferences', patch: { reset: true } })
  state = applyChange(state, state.active, posted)
  assert.deepEqual(
    state.decks.map((d) => d.lastPoster),
    [undefined, undefined],
  )
  assert.deepEqual(
    state.decks.map((d) => d.primary),
    [a.id, a.id],
  )
})

test('applying account defaults clears only image and filter overrides across decks', () => {
  const alice = { id: id(), name: 'A', handle: 'a', badge: 'A', color: '#3388cc' }
  const bob = { ...alice, id: id(), handle: 'b' }
  const state = register(register(initialState(), alice), bob)
  const images = { blur: true, shrink: false }
  const filter = { regions: ['JP'], languages: [], showRegion: false }
  const local = makeColumn(alice, 'home', defaults)
  local.overrides = { active: { filter, refreshSeconds: 90 }, paused: {} }
  const legacy = { ...makeColumn(alice, 'home', defaults), images }
  delete legacy.overrides
  const other = { ...makeColumn(bob, 'home', defaults), images }
  state.decks[0].columns = [local, other]
  state.decks.push({ ...state.decks[0], id: id(), columns: [legacy] })
  const next = applyChange(state, state.active, { type: 'apply-account-defaults', id: alice.id })
  const [first, second] = next.decks
  assert.deepEqual(first.columns[0].overrides, { active: { refreshSeconds: 90 }, paused: {} })
  assert.deepEqual(first.columns[1], other)
  assert.equal(second.columns[0].overrides.active.images, undefined)
  assert.equal(columnDisplay(next, second.columns[0]).images, defaults.images)
  assert.ok(validState(next))
  const edited = applyChange(next, state.active, {
    type: 'edit-column',
    id: local.id,
    patch: { refreshSeconds: 30, title: 'Changed' },
  })
  const restored = applyChange(edited, state.active, {
    type: 'restore-account-overrides',
    id: alice.id,
    tiles: accountTileOverrides(state, alice.id),
  })
  const home = restored.decks[0].columns[0]
  assert.equal(home.title, 'Changed')
  assert.equal(home.refreshSeconds, 30)
  assert.deepEqual(columnDisplay(restored, home).filter, filter)
  assert.deepEqual(columnDisplay(restored, restored.decks[1].columns[0]).images, images)
  assert.deepEqual(restored.decks[0].columns[1], other)
  assert.ok(validState(restored))
})

test('account browser overrides take precedence, including an explicit system default', () => {
  const p = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  let s = register(initialState(), p)
  const set = (edge) => {
    s = applyChange(s, s.active, { type: 'profile', id: p.id, patch: { edge } })
  }
  s = applyChange(s, s.active, { type: 'preferences', patch: { edge: 'Profile 1' } })
  assert.equal(browserFor(s, p.id), 'Profile 1')
  set('Default')
  assert.equal(browserFor(s, p.id), 'Default')
  assert.equal(browserFor(s), 'Profile 1')
  set('')
  assert.equal(browserFor(s, p.id), '')
  set(undefined)
  assert.equal(browserFor(s, p.id), 'Profile 1')
})

test('search edits from different windows do not overwrite other searches or cross accounts', () => {
  const a = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const b = { ...a, id: id(), handle: 'two' }
  let s = register(register(initialState(), a), b)
  const column = makeColumn(b, 'search', s.prefs.defaults, queryUrl('A', true))
  s = applyChange(s, s.active, { type: 'add-column', column, remember: true })
  const [previous] = searchesFor(s, b.id)
  assert.equal(previous, 'https://x.com/search?q=A&f=live')
  const edit = (patch) => {
    s = applyChange(s, s.active, { type: 'saved-search', profile: b.id, ...patch })
  }
  edit({ url: queryUrl('B') })
  edit({ previous, url: queryUrl('C', true) })
  edit({ previous, url: queryUrl('stale') })
  assert.deepEqual(searchesFor(s, a.id), [])
  assert.deepEqual(searchesFor(s, b.id), ['https://x.com/search?q=C&f=live', 'https://x.com/search?q=B'])
  assert.equal(s.decks[0].columns[0].url, column.url)
})

test('adding a search tile at the limit preserves all saved searches and still allows replacements', () => {
  const account = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  let state = register(initialState(), account)
  const saved = Array.from({ length: 100 }, (_, i) => 'https://x.com/search?q=' + i)
  state.profiles[0].searches = saved
  const column = makeColumn(account, 'search', defaults, queryUrl('new'))
  state = applyChange(state, state.active, { type: 'add-column', column, remember: true })
  assert.equal(state.decks[0].columns.at(-1).url, column.url)
  assert.deepEqual(searchesFor(state, account.id), saved)
  state = applyChange(state, state.active, {
    type: 'saved-search',
    profile: account.id,
    previous: saved[10],
    url: column.url,
  })
  assert.deepEqual(searchesFor(state, account.id), ['https://x.com/search?q=new', ...saved.toSpliced(10, 1)])
})

test('one column plus the persistent part of the sidebar sets the minimum width', () => {
  const {
    decks: [deck],
    prefs,
  } = initialState()
  assert.equal(minimumWidth({ ...deck, pinSidebar: false }, prefs), 262 + 12)
  assert.equal(minimumWidth({ ...deck, narrowSidebar: true }, { ...prefs, widePostText: false }), 310 + 56)
  assert.equal(minimumWidth(deck, prefs), 262 + 204)
  for (const width of [380, 1000, 1130, 1600]) {
    deck.columns[0].width = width
    const min = minimumWidth(deck, prefs)
    const available = (w) => w - Math.min(240, Math.max(204, w * 0.17))
    assert.ok(available(min) >= width && available(min - 1) < width)
  }
})

test('choosing a main account for a new deck preserves existing decks and the default', () => {
  const first = { id: id(), name: 'A', handle: 'one', badge: 'A', color: '#3388cc' }
  const second = { ...first, id: id(), handle: 'two' }
  const state = register(register(initialState(), first), second)
  const create = { type: 'create-deck', id: id(), title: 'Work', primary: second.id }
  const next = applyChange(state, state.active, create)
  assert.ok(validState(next))
  assert.equal(next.primary, first.id)
  assert.deepEqual(
    next.decks.map((d) => d.primary),
    [first.id, second.id],
  )
  assert.deepEqual(next.decks[1].columns, [])
  const removed = applyChange(state, state.active, { type: 'remove-profile', id: second.id })
  assert.throws(() => applyChange(removed, removed.active, create), /Unknown account/)
})

test('the toolbar starts pinned and older settings without pin options remain valid', () => {
  const state = initialState()
  assert.equal(state.prefs.pinToolbar, true)
  delete state.prefs.pinToolbar
  delete state.decks[0].pinSidebar
  assert.ok(validState(state))
})

test('each deck starts with its sidebar pinned and keeps its own window options', () => {
  const state = initialState()
  assert.equal(deckOptions(state.decks[0]).pinSidebar, true)
  const old = applyChange(state, state.active, {
    type: 'window',
    patch: { pinSidebar: false, narrowSidebar: true },
  })
  const other = id()
  const created = applyChange(old, old.active, { type: 'create-deck', id: other, title: 'Work' })
  assert.deepEqual(deckOptions(created.decks[1]), { pinSidebar: true, narrowSidebar: false, alwaysOnTop: false })
  const next = applyChange(created, other, { type: 'window', patch: { alwaysOnTop: true } })
  assert.deepEqual(deckOptions(next.decks[0]), { pinSidebar: false, narrowSidebar: true, alwaysOnTop: false })
  assert.deepEqual(deckOptions(next.decks[1]), { pinSidebar: true, narrowSidebar: false, alwaysOnTop: true })
  assert.deepEqual(next.prefs, state.prefs)
  assert.ok(validState(next))
  assert.equal(validState(applyChange(next, other, { type: 'preferences', patch: { pinSidebar: true } })), false)
  assert.throws(() => applyChange(next, other, { type: 'window', patch: { title: 'Changed' } }))
})

test('new tiles follow defaults across decks while legacy settings stay explicit', () => {
  const state = initialState()
  const [home, legacy] = state.decks[0].columns
  delete legacy.overrides
  legacy.images = { blur: true, shrink: false }
  const web = makeWebTile(0)
  state.decks.push({ ...state.decks[0], id: id(), columns: [web] })
  const next = applyChange(state, state.active, {
    type: 'preferences',
    patch: { defaults: { ...defaults, width: 401, refreshSeconds: 90, images: { blur: false, shrink: true } } },
  })
  assert.ok(validState(next))
  assert.deepEqual(next.decks[0].columns[1], legacy)
  assert.equal(columnDisplay(next, legacy).images.blur, true)
  assert.equal(columnDisplay(next, home).images.shrink, true)
  for (const tile of next.decks.map((d) => d.columns[0])) {
    assert.equal(tile.width, 401)
    assert.equal(tile.refreshSeconds, 90)
    assert.deepEqual(overridesOf(tile).active, {})
  }
})

test('clearing an override follows the level above and drops values that older versions remembered', () => {
  const account = {
    id: id(),
    name: 'A',
    handle: 'one',
    badge: 'A',
    color: '#3388cc',
    refreshSeconds: 0,
    images: { blur: true, shrink: false },
  }
  const state = register(initialState(), account)
  const home = makeColumn(account, 'home', defaults)
  const web = planLink(state, state.active, 'https://example.org/', account.id, { type: 'web' }).change.column
  assert.equal(web.refreshSeconds, 0)
  assert.deepEqual(web.overrides.active, {})
  state.decks[0].columns = [home]
  const change = (s, overrides) =>
    applyChange(s, state.active, { type: 'profile', id: account.id, patch: { overrides } })
  const cleared = clearOverride(overridesOf(account), 'refreshSeconds')
  const off = change(state, cleared)
  assert.equal(off.decks[0].columns[0].refreshSeconds, defaults.refreshSeconds)
  const loaded = JSON.parse(JSON.stringify(off))
  assert.ok(validState(loaded))
  assert.equal(columnDisplay(loaded, home).images.blur, true)
  loaded.profiles[0].overrides = { active: {}, paused: { images: account.images }, resume: ['images'] }
  assert.ok(validState(loaded))
  assert.deepEqual(columnDisplay(loaded, home).images, defaults.images)
  const on = change(loaded, setOverrides(loaded.profiles[0].overrides, { refreshSeconds: 90 }))
  assert.deepEqual(on.profiles[0].overrides, { active: { refreshSeconds: 90 }, paused: {} })
  assert.equal(on.decks[0].columns[0].refreshSeconds, 90)
  loaded.profiles[0].overrides.paused.refreshSeconds = -1
  assert.equal(validState(loaded), false)
})

test('a closed tile returns to its place without undoing later changes', () => {
  let state = initialState()
  const deck = state.active
  const change = (c) => (state = applyChange(state, deck, c))
  const [first, second] = state.decks[0].columns
  change({ type: 'place-tile', id: second.id, drop: { target: first.id, side: 'below' } })
  change({ type: 'link-priority', id: second.id, level: 'deck' })
  const before = state.decks[0].columns
  change({ type: 'remove-column', id: second.id })
  change({ type: 'edit-column', id: first.id, patch: { title: 'Later' } })
  const restore = { type: 'restore-column', id: second.id, before }
  change(restore)
  assert.ok(validState(state))
  const ids = before.map((c) => c.id)
  assert.deepEqual(
    state.decks[0].columns.map((c) => c.id),
    ids,
  )
  assert.deepEqual(
    state.decks[0].columns.map((c) => c.stack),
    before.map((c) => c.stack),
  )
  assert.deepEqual(
    state.decks[0].columns.map((c) => c.height),
    before.map((c) => c.height),
  )
  assert.equal(state.decks[0].columns.find((c) => c.id === first.id).title, 'Later')
  // A second click does not add it twice, and a removed account cannot come back.
  assert.equal(applyChange(state, deck, restore), state)
  const gone = { ...second, id: id(), profile: id() }
  assert.equal(applyChange(state, deck, { type: 'restore-column', id: gone.id, before: [gone] }), state)
})

test('moving a tile to another deck stays in the current deck until it is empty', () => {
  let state = initialState()
  const deck = state.active
  const [first] = state.decks[0].columns
  const other = id()
  state = applyChange(state, deck, { type: 'create-deck', id: other, title: 'Other' })
  state = { ...state, active: deck }
  for (const tile of state.decks[0].columns.toReversed()) {
    state = applyChange(state, deck, { type: 'move-to-deck', id: tile.id, to: other })
    assert.ok(validState(state))
    assert.ok(state.decks.find((d) => d.id === other).columns.some((c) => c.id === tile.id))
    assert.equal(state.active, tile.id === first.id ? other : deck)
  }
  assert.deepEqual(
    state.decks.map((d) => d.id),
    [other],
  )
})

test('a word for all tiles also covers tiles added later, and a word for chosen tiles does not', () => {
  let state = initialState()
  const deck = state.active
  const change = (c) => (state = applyChange(state, deck, c))
  const [first, second] = state.decks[0].columns
  const all = { id: id(), pattern: 'all', ignoreCase: false, everywhere: true }
  const some = { id: id(), pattern: 'some', ignoreCase: false }
  change({ type: 'save-word', list: 'blockedWords', word: all })
  change({ type: 'save-word', list: 'blockedWords', word: some, tiles: [second.id] })
  const words = (tile) => state.decks[0].columns.find((c) => c.id === tile).wordIds ?? []
  assert.deepEqual(words(first.id), [all.id])
  assert.deepEqual(words(second.id), [all.id, some.id])
  const added = { ...first, id: id(), wordIds: undefined }
  const copied = { ...second, id: id(), wordIds: [some.id] }
  change({ type: 'add-column', column: added })
  change({ type: 'add-column', column: copied })
  const web = makeWebTile(0)
  change({ type: 'add-column', column: web })
  assert.deepEqual(
    [added, copied, web].map((c) => words(c.id)),
    [[all.id], [some.id], []],
  )
  change({ type: 'apply-word', id: all.id, enabled: false })
  assert.ok(!state.prefs.blockedWords[0].everywhere)
  const later = { ...added, id: id() }
  change({ type: 'add-column', column: later })
  assert.deepEqual(words(later.id), [])
  assert.ok(validState(state))
})

test('a late editor cannot restore a removed column, a deleted deck or a previous primary account', () => {
  let state = initialState()
  const origin = state.active
  const column = state.decks[0].columns[0].id
  state = applyChange(state, origin, { type: 'remove-column', id: column })
  state = applyChange(state, origin, { type: 'edit-column', id: column, patch: { title: 'Late title' } })
  assert.ok(!state.decks[0].columns.some((c) => c.id === column))
  const account = { name: 'A', handle: 'one', badge: 'A', color: '#3388cc', id: id() }
  const another = { ...account, id: id(), handle: 'two' }
  state = register(register(state, account), another)
  const destination = id()
  state = applyChange(state, origin, { type: 'create-deck', id: destination, title: 'New' })
  state = applyChange(state, origin, { type: 'primary', id: another.id })
  const posted = { type: 'posted', deck: origin, profile: account.id, primary: account.id }
  assert.equal(applyChange(state, origin, posted).decks[0].lastPoster, undefined)
  state = applyChange(state, origin, { type: 'remove-deck', id: origin })
  assert.equal(state.active, destination)
  assert.throws(() => applyChange(state, origin, { type: 'window', patch: { alwaysOnTop: true } }))
  assert.deepEqual(applyChange(state, destination, posted), state)
  assert.throws(() => applyChange(state, destination, { type: 'remove-deck', id: destination }))
  assert.ok(validState(state))
})
