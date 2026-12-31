import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { archiveData, fetchBytes, githubRepo, safeFile, unpackPortable } from '@timelinedeck/platform/archive'
import { downloadUpdate, windowsAsset } from '@timelinedeck/platform/updates'
import {
  atBase,
  columnUrl,
  defaults,
  followsTimeline,
  id,
  incrementalTimeline,
  initialState,
  makeColumn,
  move,
  postUrl,
  queryUrl,
  register,
  reloadStatus,
  removeProfile,
  savedSearch,
  shortcut,
  snoozedTopicsOf,
  validState,
  xUrl,
} from '@timelinedeck/core/model'
import { keyAction } from '@timelinedeck/core/shortcuts'

test('X links and Windows shortcuts are normalized without accepting deceptive origins', () => {
  assert.equal(
    shortcut('[InternetShortcut]\r\nURL=http://mobile.twitter.com/example/status/42\r\n'),
    'https://x.com/example/status/42',
  )
  assert.equal(shortcut('# title\r\nhttps://x.com/home'), 'https://x.com/home')
  assert.equal(xUrl('x.com/i/lists/123'), 'https://x.com/i/lists/123')
  for (const bad of [
    'https://x.com.example.org/a',
    'https://x.com@site.com',
    'javascript:alert(1)',
    'file:///x.com',
    'https://x.com:555/a',
    'https://anonymous@x.com',
  ]) {
    assert.equal(xUrl(bad), '')
  }
})
test('home, lists and latest searches inherit the same seconds or an explicit zero', () => {
  for (const url of ['https://x.com/home', 'https://x.com/i/lists/123', queryUrl('東京タワー', true)]) {
    const user = { id: id(), handle: 'one' }
    assert.equal(makeColumn(user, 'url', defaults, url).refreshSeconds, 60)
    for (const seconds of [0, 37, 86400]) {
      const column = makeColumn(user, 'url', { ...defaults, refreshSeconds: seconds }, url)
      assert.equal(column.refreshSeconds, seconds)
      assert.equal(followsTimeline(url, column.refreshSeconds), seconds > 0)
    }
  }
  assert.ok(incrementalTimeline('https://x.com/i/lists/123/?s=20'))
  assert.ok(incrementalTimeline(queryUrl('東京タワー', true)))
  for (const url of [
    'https://x.com/notifications',
    'https://x.com/fixture/lists',
    'https://x.com/i/lists/123/members',
    'https://example.org/i/lists/123',
    queryUrl('東京タワー'),
    queryUrl('', true),
    'https://x.com/search?q=x&f=media',
  ])
    assert.equal(incrementalTimeline(url), false, url)
})
test('post menu opens the canonical status page, without media suffixes or tracking', () => {
  assert.equal(postUrl('https://twitter.com/demo_1/status/123/photo/1?s=20'), 'https://x.com/demo_1/status/123')
  assert.equal(postUrl('https://x.com/i/web/status/999#test'), 'https://x.com/i/web/status/999')
  for (const invalid of [
    'https://x.com/demo/status/no-id',
    'https://example.org/a/status/123',
    'https://x.com/search?q=/demo/status/33',
    'file:///a/status/123',
    'https://x.com/name',
  ])
    assert.equal(postUrl(invalid), '')
})
test('search history keeps order, UTF-8 and ordering filters, ignoring tracking', () => {
  const text = '桜 #景色 & 海+空'
  const first = queryUrl(text, true)
  const plain = queryUrl(text)
  const saved = savedSearch(first, savedSearch(plain, savedSearch(first, [])))
  assert.equal(saved.length, 2)
  assert.equal(new URL(saved[0]).searchParams.get('q'), text)
  assert.ok(atBase(first, saved[0]))
  assert.ok(!atBase(first, plain))
})
test('registration only clears demo columns, self columns follow handles, removal affects every deck', () => {
  const one = { id: id(), handle: 'one', name: 'First', color: '#eca012', badge: '1' }
  const two = { ...one, id: id(), handle: 'two' }
  const first = register(initialState(), one)
  assert.deepEqual(first.decks[0].columns, [])
  assert.ok(validState(first))
  const lists = makeColumn(one, 'lists', defaults)
  const home = makeColumn(one, 'home', defaults)
  first.decks[0].columns.push(home)
  first.decks.push({ id: id(), title: 'Lists', primary: one.id, columns: [lists] })
  const state = register(first, two)
  assert.equal(state.active, first.active)
  assert.deepEqual(
    state.decks.map((d) => d.columns),
    [[home], [lists]],
  )
  assert.equal(state.primary, one.id)
  assert.equal(state.decks[0].primary, one.id)
  state.decks[0].columns.push(makeColumn(two, 'notifications', defaults))
  assert.equal(columnUrl(lists, two), 'https://x.com/two/lists')
  assert.equal(
    columnUrl(makeColumn(one, 'url', defaults, 'https://x.com/one/lists'), two),
    'https://x.com/one/lists',
  )
  assert.ok(validState(state))
  const clean = removeProfile(state, one.id)
  assert.equal(clean.decks[1].columns.length, 0)
  assert.deepEqual(
    clean.decks.map((d) => d.primary),
    [two.id, two.id],
  )
  assert.equal(clean.primary, two.id)
  assert.ok(validState(clean))
  clean.decks[0].columns[0].url = 'https://notx.com'
  assert.ok(!validState(clean))
})
test('removing an account repairs only the decks that used it, including the last posting account', () => {
  const a = { id: id(), handle: 'a', name: 'A', color: '#eca012', badge: 'A' }
  const b = { ...a, id: id(), handle: 'b' }
  const c = { ...a, id: id(), handle: 'c' }
  const state = [a, b, c].reduce(register, initialState())
  state.primary = c.id
  state.decks.push({ id: id(), title: 'Work', primary: b.id, lastPoster: a.id, columns: [] })
  const removed = removeProfile(state, a.id)
  assert.deepEqual(
    removed.decks.map((d) => d.primary),
    [c.id, b.id],
  )
  assert.equal(removed.decks[1].lastPoster, undefined)
  assert.ok(validState(removed))
  const empty = removeProfile(removeProfile(removed, c.id), b.id)
  assert.ok(validState(empty))
  assert.deepEqual(
    register(empty, b).decks.map((d) => d.primary),
    [b.id, b.id],
  )
})
test('adding an account leaves shared column defaults alone and follows default snoozes until set', () => {
  const profile = { id: id(), handle: 'one', name: 'First', color: '#eca012', badge: '1' }
  const before = register(initialState(), profile)
  const shared = { ...defaults, width: 425, sidebar: true, header: false, composer: true, refreshSeconds: 82 }
  before.prefs = { ...before.prefs, defaults: shared, defaultSnoozedTopics: ['sports', 'ai'] }
  const after = register(before, { ...profile, id: id() })
  assert.deepEqual(after.prefs.defaults, shared)
  assert.equal(after.decks[0].columns.length, 0)
  const custom = register(after, { ...profile, id: id(), snoozedTopics: [] })
  assert.deepEqual(custom.profiles[2].snoozedTopics, [])
  assert.deepEqual(custom.prefs.defaultSnoozedTopics, ['sports', 'ai'])
  assert.deepEqual(
    after.profiles.map((p) => p.snoozedTopics),
    [undefined, undefined],
  )
  assert.deepEqual(snoozedTopicsOf(after, after.profiles[1]), ['sports', 'ai'])
  after.prefs.defaultSnoozedTopics = ['crypto']
  assert.deepEqual(snoozedTopicsOf(after, after.profiles[1]), ['crypto'])
  assert.deepEqual(snoozedTopicsOf(custom, custom.profiles[2]), [])
  for (const value of [['ai', 'ai'], ['bad'], null]) {
    assert.ok(!validState({ ...after, prefs: { ...after.prefs, defaultSnoozedTopics: value } }))
  }
})
test('reload pauses while reading, editing in a column, searching or away from the column page', () => {
  assert.equal(reloadStatus(true, true, 0, false, false), 'running')
  assert.equal(reloadStatus(false, true, 0, false, false), 'off')
  assert.equal(reloadStatus(true, true, 9, false, false), 'scroll')
  assert.equal(reloadStatus(true, false, 0, false, false), 'away')
  assert.equal(reloadStatus(true, true, 0, true, false), 'edit')
  assert.equal(reloadStatus(true, true, 0, false, true), 'busy')
  assert.equal(reloadStatus(true, true, 0, false, false, true), 'hover')
  assert.equal(reloadStatus(true, true, 20, false, false, true), 'scroll')
})
test('IME confirmation and cancellation do not submit, switch accounts, search or close the editor', () => {
  for (const [key, action] of [
    ['Enter', 'submit'],
    ['p', 'nextProfile'],
    ['k', 'search'],
    ['Escape', 'escape'],
  ]) {
    const event = { key, ctrlKey: key !== 'Escape' }
    assert.equal(keyAction({ ...event, isComposing: true }, true), '')
    assert.equal(keyAction({ ...event, isComposing: false }, true), action)
  }
})
test('movement preserves identity and keyboard shortcuts respect editing and IME', () => {
  const a = [1, 2, 3]
  assert.deepEqual(move(a, 0, 2), [2, 3, 1])
  assert.equal(move(a, 0, -1), a)
  for (const key of ['ArrowLeft', 'f', 'l', 'b', 'r', 'ArrowUp']) {
    assert.equal(keyAction({ key, ctrlKey: true }, true), '')
    assert.equal(keyAction({ key, ctrlKey: true, isComposing: true }, false), '')
  }
  assert.equal(keyAction({ key: 'ArrowLeft', ctrlKey: true, shiftKey: true }, false), 'moveLeft')
  for (const [key, post, head] of [['ArrowUp', 'previous', 'newerHead'], ['ArrowDown', 'next', 'olderHead']]) {
    assert.equal(keyAction({ key, ctrlKey: true }, false), post)
    const jump = { key, ctrlKey: true, shiftKey: true }
    assert.equal(keyAction(jump, false), head)
    assert.equal(keyAction(jump, true), '')
    assert.equal(keyAction({ ...jump, isComposing: true }, false), '')
  }
  assert.equal(keyAction({ key: 'Backspace' }, true), '')
})
test('extension archives must remain in their staging folder', () => {
  assert.equal(githubRepo('https://github.com/owner/repo.git'), 'owner/repo')
  assert.equal(githubRepo('https://example.com/owner/repo'), '')
  for (const entry of [
    '../manifest.json',
    'C:/path',
    '/absolute',
    './file',
    'a\\b',
    'a/../b',
    'aux.txt',
    'data:part',
    'name.',
  ])
    assert.equal(safeFile(entry), false, entry)
  assert.equal(safeFile('extension/scripts/content.js'), true)
  const crx = Buffer.from('4372323403000000020000000000504b', 'hex')
  assert.equal(archiveData(crx).toString(), 'PK')
})

test('downloads enforce the byte limit even for a stream with no declared length', async (t) => {
  const url = 'https://example.invalid/archive.zip'
  let cancelled = false
  const responses = [
    new Response('abc'),
    new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2))
        controller.enqueue(Uint8Array.of(3, 4))
      },
      cancel() { cancelled = true },
    })),
    new Response('x', { status: 503 }),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  assert.equal((await fetchBytes(url, 3)).toString(), 'abc')
  await assert.rejects(fetchBytes(url, 3), /File too large/)
  assert.ok(cancelled)
  await assert.rejects(fetchBytes(url, 3), /503/)
})

test('Windows updates pin the release repository, version, architecture and checksum', async () => {
  const name = 'TimelineDeck-win32-x64.zip'
  const url = 'https://github.com/owner/app/releases/download/v1.10.0/' + name
  const digest = 'sha256:' + '0'.repeat(64)
  const release = { tag_name: 'v1.10.0', assets: [{ name, browser_download_url: url, digest, size: 12 }] }
  const pick = (version, releases = [release], installed = false) =>
    windowsAsset('owner/app', version, 'x64', installed, releases)
  assert.equal(pick('1.9.9').url, url)
  assert.equal(pick('1.10.0-alpha.1').url, url)
  assert.equal(pick('1.10.0'), null)
  assert.equal(pick('1.10.1-alpha.1'), null)
  assert.equal(pick('1.11.0'), null)
  assert.throws(() => windowsAsset('other/app', '1.9.0', 'x64', false, [release]))
  assert.throws(() => windowsAsset('owner/app', '1.9.0', 'arm64', false, [release]))
  const preview = (version) => {
    const exe = 'TimelineDeck-Setup-' + version + '-x64.exe'
    const link = 'https://github.com/owner/app/releases/download/v' + version + '/' + exe
    return {
      tag_name: 'v' + version,
      prerelease: true,
      assets: [{ name: exe, browser_download_url: link, digest, size: 32 }],
    }
  }
  const releases = [
    preview('1.10.0-alpha.9.2.3'),
    { ...preview('2.0.0-alpha.1'), draft: true },
    preview('1.10.0-alpha.10'),
  ]
  assert.equal(pick('1.10.0-alpha.9.2.2', releases, true).tag, 'v1.10.0-alpha.10')
  releases[0].assets[0].digest = null
  assert.equal(pick('1.10.0-alpha.9.2.2', releases, true).tag, 'v1.10.0-alpha.10')
  assert.equal(pick('1.9.9', releases, true), null)
  assert.equal(pick('1.10.0-alpha.10', releases, true), null)
  releases.push(preview('1.10.0-beta.1'), preview('1.10.0-beta.10'))
  assert.equal(pick('1.10.0-alpha.10', releases, true).tag, 'v1.10.0-beta.10')
  releases.push(preview('2.0.0-alpha.1'))
  assert.equal(pick('1.10.0-beta.2', releases, true).tag, 'v1.10.0-beta.10')
  assert.equal(pick('1.10.0-beta.10', releases, true), null)
  assert.equal(pick('1.10.0-beta.10').url, url)
  assert.equal(pick('1.9.9', releases, true), null)
  assert.throws(() => pick('1.9.9', [release], true))
  for (const patch of [{ digest: null }, { size: -1 }, { size: 300 * 1024 ** 2 }])
    assert.throws(() => pick('1.9.9', [{ ...release, assets: [{ ...release.assets[0], ...patch }] }]))
  await assert.rejects(unpackPortable(Buffer.from('invalid'), digest, '.'), /checksum mismatch/)
})

test('automatic app downloads reject unrelated redirects, excess bytes and corrupted payloads', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'deck-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const asset = {
    url: 'https://github.com/owner/app/releases/download/v1/test.zip',
    size: 3,
    digest: 'sha256:' + '0'.repeat(64),
  }
  const replies = [
    Response.redirect('https://release-assets.githubusercontent.com.invalid/payload'),
    Response.redirect('https://release-assets.githubusercontent.com/payload'),
    new Response('abcd'),
    new Response('abc'),
  ]
  t.mock.method(globalThis, 'fetch', async () => replies.shift())
  await assert.rejects(downloadUpdate(asset, join(dir, 'redirect')), /redirect/)
  await assert.rejects(downloadUpdate(asset, join(dir, 'excess')), /too large/)
  await assert.rejects(downloadUpdate(asset, join(dir, 'corrupt')), /checksum mismatch/)
})

test('a slow update download continues while data arrives and stops when it stalls', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'deck-update-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const data = Buffer.from('slowly')
  const asset = {
    tag: 'v1.0.0',
    url: 'https://github.com/a/b/releases/download/v1.0.0/file.zip',
    digest: 'sha256:' + createHash('sha256').update(data).digest('hex'),
    size: data.length,
  }
  // One byte every 100 ms takes longer in total than the 400 ms stall limit.
  const reply = (count) => async (_, { signal }) =>
    new Response(
      new ReadableStream({
        async start(stream) {
          signal.addEventListener('abort', () => stream.error(signal.reason))
          for (const byte of data.subarray(0, count)) {
            await new Promise((resolve) => setTimeout(resolve, 100))
            stream.enqueue(Uint8Array.of(byte))
          }
          if (count === data.length) stream.close()
        },
      }),
    )
  const request = t.mock.method(globalThis, 'fetch', reply(data.length))
  await downloadUpdate(asset, join(dir, 'slow'), 400)
  assert.deepEqual(await readFile(join(dir, 'slow')), data)
  request.mock.mockImplementation(reply(2))
  await assert.rejects(downloadUpdate(asset, join(dir, 'stalled'), 400), /stalled/)
})
