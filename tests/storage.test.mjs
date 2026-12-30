import assert from 'node:assert/strict'
import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { id, initialState, register } from '@timelinedeck/core/model'
import { deckOptions } from '@timelinedeck/core/workspace'
import {
  importPreviousSettings,
  prepareStorage,
  storageInstallRoot,
  readSettings,
  writeSettings,
} from '@timelinedeck/platform/storage'
import { parseSettings } from '@timelinedeck/core/settings'

test('retiring lightweight timelines preserves the rest of the saved deck', () => {
  const state = initialState()
  const saved = { ...state, prefs: { ...state.prefs, sharedTimeline: true } }
  delete saved.prefs.sharedSpa
  assert.deepEqual(parseSettings(JSON.stringify(saved), {}).state, state)
  assert.equal(state.prefs.sharedSpa, false)
  saved.prefs.sharedSpa = true
  assert.equal(parseSettings(JSON.stringify(saved), {}).state.prefs.sharedSpa, true)
})

test('hardware acceleration is on unless the settings turn it off', () => {
  const state = initialState()
  const read = () => parseSettings(JSON.stringify(state), {}).state.prefs.hardwareAcceleration
  assert.notEqual(read(), false)
  for (const enabled of [false, true]) {
    state.prefs = { ...state.prefs, hardwareAcceleration: enabled }
    assert.equal(read(), enabled)
  }
  state.prefs.hardwareAcceleration = 'false'
  assert.throws(read)
})

test('renaming imports settings once, retaining both legacy and custom session paths', () => {
  for (const custom of [false, true]) {
    const root = fs.mkdtempSync(path.resolve('.test-legacy-'))
    const old = path.join(root, 'My TweetDeck')
    const original = path.join(old, 'deck.json')
    const file = path.join(root, 'TimelineDeck', 'deck.json')
    const state = initialState()
    const storage = custom
      ? { profile: path.join(root, 'profile'), session: path.join(root, 'session') }
      : { profile: old, session: old }
    fs.mkdirSync(old)
    const contents = JSON.stringify(custom ? { ...state, storage } : state)
    fs.writeFileSync(original, contents)
    try {
      const isolated = path.join(root, 'test', 'deck.json')
      importPreviousSettings(isolated, root)
      assert.equal(fs.existsSync(isolated), false)
      importPreviousSettings(file, root)
      assert.deepEqual(readSettings(file, {}), { state, storage, hasStorage: true })
      const newer = initialState()
      writeSettings(file, newer, storage)
      importPreviousSettings(file, root)
      assert.deepEqual(readSettings(file, {}).state, newer)
      assert.equal(fs.readFileSync(original, 'utf8'), contents)
    } finally {
      fs.unlinkSync(original)
      fs.unlinkSync(file)
      fs.rmdirSync(old)
      fs.rmdirSync(path.dirname(file))
      fs.rmdirSync(root)
    }
  }
})

test('shared searches migrate once into separate account lists with ad hiding off', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-deck-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const one = { id: id(), handle: 'one', name: 'One', color: '#268de6', badge: '1' }
  const old = register(register(initialState(), one), { ...one, id: id(), handle: 'two' })
  for (const p of old.profiles) delete p.searches
  old.prefs = { ...old.prefs }
  delete old.prefs.hideAds
  delete old.prefs.rateReservePercent
  old.searches = ['https://x.com/search?q=Tokyo&f=live']
  try {
    fs.writeFileSync(file, JSON.stringify(old))
    const { state } = readSettings(file, paths)
    assert.equal(state.prefs.hideAds, false)
    assert.equal(state.prefs.rateReservePercent, 50)
    for (const value of [-1, 101, 0.5, '25', null])
      assert.throws(
        () => writeSettings(file, { ...state, prefs: { ...state.prefs, rateReservePercent: value } }, paths),
        /Invalid/,
      )
    state.prefs.rateReservePercent = 0
    assert.deepEqual(state.searches, [])
    assert.deepEqual(
      state.profiles.map((p) => p.searches),
      [old.searches, old.searches],
    )
    state.profiles[0].searches.pop()
    writeSettings(file, state, paths)
    const restored = register(readSettings(file, paths).state, { ...one, id: id(), handle: 'three' })
    assert.equal(restored.prefs.rateReservePercent, 0)
    assert.deepEqual(
      restored.profiles.map((p) => p.searches),
      [[], old.searches, []],
    )
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('legacy decks inherit the old primary once and keep independent choices after restore', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-deck-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const one = { id: id(), handle: 'one', name: 'One', color: '#268de6', badge: '1' }
  const two = { ...one, id: id(), handle: 'two' }
  const old = register(register(initialState(), one), two)
  delete old.decks[0].primary
  old.decks.push({ id: id(), title: 'Work', columns: [] })
  old.last = two.id
  try {
    fs.writeFileSync(file, JSON.stringify(old))
    const { state } = readSettings(file, paths)
    assert.deepEqual(
      state.decks.map((d) => d.primary),
      [one.id, one.id],
    )
    assert.equal(state.decks[0].lastPoster, two.id)
    assert.equal(state.decks[1].lastPoster, undefined)
    state.decks[1].primary = two.id
    writeSettings(file, state, paths)
    assert.deepEqual(readSettings(file, paths).state, state)
    state.decks[1].primary = id()
    assert.throws(() => writeSettings(file, state, paths), /Invalid/)
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('scroll activation defaults on for new and existing settings and stays off when disabled', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-legacy-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const state = initialState()
  const { activateOnScroll, ...prefs } = state.prefs
  try {
    fs.writeFileSync(file, JSON.stringify({ ...state, prefs }))
    assert.equal(activateOnScroll, true)
    const restored = readSettings(file, paths).state
    assert.equal(restored.prefs.activateOnScroll, true)
    restored.prefs.activateOnScroll = false
    writeSettings(file, restored, paths)
    assert.equal(readSettings(file, paths).state.prefs.activateOnScroll, false)
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('the removed external composer and timestamp options are dropped from older settings', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-legacy-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const state = initialState()
  try {
    fs.writeFileSync(
      file,
      JSON.stringify({ ...state, prefs: { ...state.prefs, outsideCompose: true, outsideTime: true } }),
    )
    const restored = readSettings(file, paths).state
    assert.deepEqual(restored.prefs, state.prefs)
    writeSettings(file, restored, paths)
    assert.equal(fs.readFileSync(file, 'utf8').includes('outside'), false)
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('legacy media options migrate without turning on always-on-top or losing save buttons', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-legacy-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const state = initialState()
  const { mediaViewer, widePostText, ...defaults } = state.prefs
  const flags = { zoomImage: false, zoomVideo: false, overlay: false, download: false }
  try {
    for (const key of ['', ...Object.keys(flags)]) {
      const prefs = { ...defaults, ...flags }
      if (key) prefs[key] = true
      fs.writeFileSync(file, JSON.stringify({ ...state, prefs }))
      const restored = readSettings(file, paths).state
      assert.equal(deckOptions(restored.decks[0]).alwaysOnTop, false)
      assert.deepEqual(restored.prefs, {
        ...state.prefs,
        widePostText: true,
        mediaViewer: !!key,
        download: key === 'download',
      })
    }
    fs.writeFileSync(file, JSON.stringify({ ...state, prefs: { ...defaults, ...flags, zoomVideo: 'false' } }))
    assert.throws(() => readSettings(file, paths), /Invalid/)
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('legacy refresh clocks migrate once, retaining disabled columns and the faster Home timer', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-legacy-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  try {
    const old = structuredClone(initialState())
    const { prefs } = old
    delete prefs.defaultSnoozedTopics
    prefs.auto = true
    prefs.interval = 85
    const columns = old.decks[0].columns
    for (const display of [prefs.defaults, ...columns]) {
      delete display.refreshSeconds
      display.minutes = 0
    }
    columns[2].minutes = 7
    function load() {
      fs.writeFileSync(file, JSON.stringify(old))
      return readSettings(file, paths).state
    }
    const migrated = load()
    assert.equal(migrated.prefs.defaults.refreshSeconds, 60)
    assert.deepEqual(migrated.prefs.defaultSnoozedTopics, [])
    assert.deepEqual(
      migrated.decks[0].columns.map((c) => c.refreshSeconds),
      [85, 0, 420, 0],
    )
    assert.ok(!('auto' in migrated.prefs) && !('interval' in migrated.prefs))
    assert.ok(migrated.decks[0].columns.every((c) => !('minutes' in c)))
    writeSettings(file, migrated, paths)
    assert.deepEqual(readSettings(file, paths).state, migrated)
    columns[0].minutes = 1
    prefs.defaults.minutes = 3
    assert.equal(load().decks[0].columns[0].refreshSeconds, 60)
    assert.equal(load().prefs.defaults.refreshSeconds, 180)
    prefs.auto = false
    columns[0].minutes = 0
    assert.equal(load().decks[0].columns[0].refreshSeconds, 0)
    columns[0].minutes = '1'
    assert.throws(load, /Invalid/)
    for (const seconds of [1, 4, 86401, 5.5, null, '60']) {
      migrated.decks[0].columns[0].refreshSeconds = seconds
      assert.throws(() => writeSettings(file, migrated, paths), /Invalid/)
    }
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})
test('old preferences default to 60 minutes, zero stays disabled, invalid idle intervals are rejected', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-idle-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const state = initialState()
  try {
    const { idleMinutes, ...prefs } = state.prefs
    assert.equal(idleMinutes, 60)
    fs.writeFileSync(file, JSON.stringify({ ...state, prefs }))
    assert.equal(readSettings(file, paths).state.prefs.idleMinutes, 60)
    for (const value of [0, 1, 120]) {
      writeSettings(file, { ...state, prefs: { ...prefs, idleMinutes: value } }, paths)
      assert.equal(readSettings(file, paths).state.prefs.idleMinutes, value)
    }
    for (const value of [-1, 0.5, '60', null])
      assert.throws(
        () => writeSettings(file, { ...state, prefs: { ...prefs, idleMinutes: value } }, paths),
        /Invalid/,
      )
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('old exports use the selected folders and a bad restore cannot overwrite settings', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-config-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: path.join(dir, 'sessions') }
  const state = initialState()
  const original = '\uFEFF' + JSON.stringify(state)
  fs.writeFileSync(file, original)
  assert.deepEqual(readSettings(file, paths), { state, storage: paths, hasStorage: false })
  assert.throws(() => writeSettings(file, { ...state, active: 'missing' }, paths, true))
  assert.equal(fs.readFileSync(file, 'utf8'), original)
  writeSettings(file, state, paths, true)
  assert.deepEqual(readSettings(file, { profile: dir, session: dir }), { state, storage: paths, hasStorage: true })
  const backup = fs.readdirSync(dir).find((name) => name.endsWith('.bak'))
  assert.equal(fs.readFileSync(path.join(dir, backup), 'utf8'), original)
  fs.unlinkSync(path.join(dir, backup))
  fs.unlinkSync(file)
  fs.rmdirSync(dir)
})

test('storage rejects relative paths, drive roots and files inside the installation', () => {
  const install = path.resolve('out', 'TimelineDeck-win32-x64')
  for (const value of ['relative', path.parse(install).root, install, path.join(install, 'data')]) {
    assert.throws(() => prepareStorage({ profile: value, session: value }, install))
  }
})

test('shared window options fill missing deck options once without replacing explicit choices', () => {
  const dir = fs.mkdtempSync(path.resolve('.test-legacy-'))
  const file = path.join(dir, 'deck.json')
  const paths = { profile: dir, session: dir }
  const state = initialState()
  const other = { ...state.decks[0], id: id(), columns: [] }
  state.decks[0] = { ...state.decks[0], pinSidebar: true, narrowSidebar: true }
  state.decks.push({ ...other, pinSidebar: false, alwaysOnTop: false }, { ...other, id: id() })
  state.prefs = { ...state.prefs, alwaysOnTop: true, pinSidebar: true, narrowSidebar: false }
  try {
    fs.writeFileSync(file, JSON.stringify(state))
    const restored = readSettings(file, paths).state
    assert.deepEqual(restored.prefs, initialState().prefs)
    assert.deepEqual(restored.decks.map(deckOptions), [
      { alwaysOnTop: true, pinSidebar: true, narrowSidebar: true },
      { alwaysOnTop: false, pinSidebar: false, narrowSidebar: false },
      { alwaysOnTop: true, pinSidebar: true, narrowSidebar: false },
    ])
    restored.decks[0].pinSidebar = false
    writeSettings(file, restored, paths)
    assert.deepEqual(readSettings(file, paths).state, restored)
    for (const key of ['alwaysOnTop', 'pinSidebar', 'narrowSidebar']) {
      const invalid = structuredClone(state)
      invalid.decks[1][key] = 'false'
      fs.writeFileSync(file, JSON.stringify(invalid))
      assert.throws(() => readSettings(file, paths), /Invalid/)
    }
  } finally {
    fs.unlinkSync(file)
    fs.rmdirSync(dir)
  }
})

test('packaged macOS refuses every bundle directory, aliases and new descendants', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-storage-'))
  try {
    const bundle = path.join(parent, 'TimelineDeck.app')
    const bin = path.join(bundle, 'Contents', 'MacOS')
    const resources = path.join(bundle, 'Contents', 'Resources')
    const alternate = path.join(parent, 'alias')
    const external = path.join(parent, 'external')
    fs.mkdirSync(bin, { recursive: true })
    fs.mkdirSync(resources)
    const installDir = storageInstallRoot(path.join(bin, 'TimelineDeck'), 'darwin')
    assert.equal(installDir, bundle)
    const verify = (profile, session = external) => prepareStorage({ profile, session }, installDir, 'darwin')
    for (const inside of [
      bundle,
      path.join(bundle, 'data'),
      path.join(resources, 'new', 'data'),
      path.join(parent, 'tImElInEdEcK.ApP', 'data'),
    ]) {
      assert.throws(() => verify(inside), /outside the installation/)
      assert.throws(() => verify(external, inside), /outside the installation/)
    }
    if (process.platform !== 'win32') {
      fs.symlinkSync(resources, alternate, 'dir')
      assert.throws(() => verify(path.join(alternate, 'new', 'data')), /outside the installation/)
    }
    assert.equal(fs.existsSync(external), false)
    assert.deepEqual(fs.readdirSync(resources), [])
    assert.deepEqual(verify(external), { profile: external, session: external })
  } finally {
    fs.rmSync(parent, { recursive: true, force: true })
  }
})
