import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { defaults, initialState } from '@timelinedeck/core/model'

test('an exposed tile can resume from a host pulse even when Chromium stops its timers', () => {
  const ipcRenderer = new EventEmitter()
  const ticks = []
  ipcRenderer.send = (channel, type, value) => {
    if (channel === 'guest' && type === 'refresh-tick') ticks.push(value)
  }
  const location = new URL('https://x.com/search?q=left&f=live')
  const document = {
    readyState: 'loading',
    visibilityState: 'hidden',
    body: {},
    querySelector: () => null,
    querySelectorAll: () => [],
  }
  // Replay the bundled preload's IPC with no renderer timers or paint events.
  runInNewContext(readFileSync('dist/guest.cjs', 'utf8'), {
    require: (name) => {
      assert.equal(name, 'electron')
      return { ipcRenderer }
    },
    process: { isMainFrame: true },
    window: { addEventListener() {} },
    document,
    location,
    URL,
    performance,
    scrollY: 0,
    setTimeout() {},
    clearTimeout() {},
  })
  const config = {
    mode: 'column',
    url: location.href,
    prefs: initialState().prefs,
    display: { ...defaults, refreshSeconds: 5 },
  }
  const pulse = (visible, busy = false) => {
    ipcRenderer.emit('config', {}, { ...config, visible, paused: !visible, busy })
    ipcRenderer.emit('command', {}, 'refresh-pulse')
  }
  pulse(false)
  assert.deepEqual(ticks, [])
  pulse(true)
  assert.deepEqual(ticks, ['ready'])
  pulse(true, true)
  assert.deepEqual(ticks, ['ready', 'paused'])
  document.visibilityState = 'visible'
  pulse(true)
  assert.deepEqual(ticks, ['ready', 'paused'], 'The regular renderer timer owns visible pages')
  ipcRenderer.emit('command', {}, 'refresh-watchdog')
  assert.deepEqual(ticks, ['ready', 'paused', 'ready'], 'A stalled visible renderer needs the host clock')
  pulse(false)
  ipcRenderer.emit('command', {}, 'refresh-watchdog')
  assert.equal(ticks.length, 3)
})
