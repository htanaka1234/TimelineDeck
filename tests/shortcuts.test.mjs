import test from 'node:test'
import assert from 'node:assert/strict'
import { initialState } from '@timelinedeck/core/model'
import { parseSettings } from '@timelinedeck/core/settings'
import {
  assignShortcut,
  comboLabel,
  defaultShortcuts,
  keyAction,
  keyCombo,
  shortcutActions,
  shortcutOwners,
  shortcutProblem,
  usesShortcut,
  validShortcuts,
} from '@timelinedeck/core/shortcuts'

const ctrl = (key, rest) => ({ key, ctrlKey: true, ...rest })

test('every default key is assignable, unique and runs its action', () => {
  const all = Object.values(defaultShortcuts).flat()
  assert.equal(new Set(all).size, all.length)
  assert.ok(validShortcuts(defaultShortcuts))
  for (const action of shortcutActions) {
    for (const combo of defaultShortcuts[action]) {
      const key = combo.replace(/^(?:Ctrl\+)?(?:Shift\+)?/, '')
      const event = { key, ctrlKey: combo.includes('Ctrl+'), shiftKey: combo.includes('Shift+') }
      assert.equal(keyCombo(event), combo)
      assert.equal(keyAction(event, false), action === 'fullscreen' ? '' : action)
    }
  }
})

test('a key belongs to one action, and the previous keys stop working', () => {
  assert.deepEqual(shortcutOwners('like', ['Ctrl+B']), ['bookmark'])
  let keys = assignShortcut('like', ['Ctrl+B', 'G'])
  assert.deepEqual(keys, { like: ['Ctrl+B', 'G'], bookmark: ['Ctrl+Shift+B'] })
  assert.equal(keyAction(ctrl('b'), false, keys), 'like')
  assert.equal(keyAction({ key: 'g' }, false, keys), 'like')
  assert.equal(keyAction({ key: 'G', shiftKey: true }, false, keys), '')
  assert.equal(keyAction(ctrl('l'), false, keys), '')
  // Resetting takes the default key back, and only changes are stored.
  keys = assignShortcut('bookmark', defaultShortcuts.bookmark, keys)
  assert.deepEqual(keys, { like: ['G'] })
  assert.deepEqual(assignShortcut('like', defaultShortcuts.like, keys), {})
  assert.ok(usesShortcut('fullscreen', { key: 'F11' }))
  assert.ok(!usesShortcut('fullscreen', { key: 'F11', shiftKey: true }))
  assert.ok(!usesShortcut('fullscreen', { key: 'F11' }, { fullscreen: ['F8'] }))
})

test('typing and text editing take priority over custom keys', () => {
  const keys = { search: ['G', 'Ctrl+ArrowLeft', 'Ctrl+G'] }
  assert.ok(validShortcuts(keys))
  assert.equal(keyAction({ key: 'g' }, true, keys), '')
  assert.equal(keyAction(ctrl('ArrowLeft'), true, keys), '')
  assert.equal(keyAction(ctrl('g'), true, keys), 'search')
  assert.equal(keyAction(ctrl('g', { isComposing: true }), true, keys), '')
  assert.equal(keyAction(ctrl('g', { altKey: true }), false, keys), '')
  for (const combo of ['Ctrl+1', 'Ctrl+C', 'Ctrl+Shift+V', 'Enter', 'ArrowDown'])
    assert.equal(shortcutProblem('search', combo), 'reserved', combo)
  for (const combo of ['G', 'Home', 'Ctrl+Backspace']) {
    assert.equal(shortcutProblem('quit', combo), 'command', combo)
    assert.equal(shortcutProblem('like', combo), undefined, combo)
  }
  assert.equal(keyCombo({ key: '?', shiftKey: true }), '?')
  assert.equal(keyCombo(ctrl('+')), 'Ctrl++')
  assert.equal(comboLabel('Ctrl++'), 'Ctrl + +')
  for (const key of ['Shift', 'Process', 'Escape', 'MediaPlay', '\u0000']) assert.equal(keyCombo({ key }), '')
})

test('shortcuts survive saving, and settings with invalid ones are rejected', () => {
  const state = initialState()
  const read = (shortcuts) =>
    parseSettings(JSON.stringify({ ...state, prefs: { ...state.prefs, shortcuts } }), {}).state.prefs.shortcuts
  assert.equal(read(undefined), undefined)
  assert.deepEqual(read({ like: ['Ctrl+Shift+J'], quit: [] }), { like: ['Ctrl+Shift+J'], quit: [] })
  for (const invalid of [
    [],
    null,
    { unknown: ['F8'] },
    { like: 'F8' },
    { like: ['Alt+J'] },
    { like: ['Ctrl+j'] },
    { like: ['Shift+?'] },
    { like: ['Ctrl+1'] },
    { like: ['F8', 'F8'] },
    { like: Array.from({ length: 9 }, (_, i) => 'F' + (i + 1)) },
    { quit: ['Q'] },
  ])
    assert.throws(() => read(invalid), JSON.stringify(invalid))
})
