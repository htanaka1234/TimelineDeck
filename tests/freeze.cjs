const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { app, BrowserWindow, session, webContents } = require('electron')
const { initialState, register, makeColumn, defaults, id, queryUrl } = require('@timelinedeck/core/model')

// Playwright emulates page focus, which keeps Chromium timers running even after a successful freeze command.
const dir = fs.mkdtempSync(path.resolve('.test-freeze-'))
const profile = { id: id(), handle: 'sleep', name: 'Test', badge: 'T', color: '#3388cc' }
const state = register(initialState(), profile)
const columns = ['first', 'second', 'third', 'fourth'].map((q, i) =>
  makeColumn(profile, 'url', { ...defaults, width: 480, refreshSeconds: i === 1 ? 90 : 120 }, queryUrl(q, true)),
)
state.decks[0].columns = columns
fs.writeFileSync(path.join(dir, 'deck.json'), JSON.stringify(state))
app.setPath('userData', dir)
app.getAppPath = () => process.cwd()
app.whenReady().then(() => {
  const ses = session.fromPartition('persist:deck-' + profile.id)
  ses.protocol.handle(
    'https',
    () =>
      new Response('<!doctype html><main style="height:3200px">Timeline</main>', {
        headers: { 'Content-Type': 'text/html' },
      }),
  )
})
require('../dist/main.cjs')

async function run() {
  const { until } = await import('./windows.mjs')
  const tile = () => webContents.getAllWebContents().find((w) => w.getURL() === columns[0].url && !w.isLoading())
  await until(tile, 'Tile did not load')
  const deck = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html'))
  // Pages in a window that is not shown never become visible.
  if (process.platform === 'linux') deck.show()
  else deck.showInactive()
  deck.setSize(580, 650)
  const wc = tile()
  const events = []
  let shown = false
  const log = []
  wc.on('console-message', ({ message }) => {
    if (message === 'freeze' || message === 'resume') events.push(message)
    if (message === 'shown') shown = true
    log.push(Math.round(performance.now()) + ' ' + message)
  })
  await wc.executeJavaScript(`(async () => {
    for (const type of ['freeze', 'resume']) document.addEventListener(type, () => console.log(type))
    const canvas = document.createElement('canvas')
    const video = document.body.appendChild(document.createElement('video'))
    video.muted = true
    video.srcObject = canvas.captureStream(5)
    const ctx = canvas.getContext('2d')
    setInterval(() => ctx.fillRect(0,0,10,10),100)
    await video.play()
    scrollTo(0,420)
    // Reproduce a page that Chromium keeps hidden after it resumed. The wait
    // skips the regular visibility change that surrounds the resume.
    const { get } = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')
    let state = ''
    document.addEventListener('freeze', () => (state = 'frozen'))
    document.addEventListener('resume', () => setTimeout(() => (state = 'stuck'), 100))
    document.addEventListener('visibilitychange', () => {
      console.log('visibility ' + get.call(document) + ' ' + state)
      if (state !== 'stuck' || get.call(document) !== 'visible') return
      state = ''
      console.log('shown')
    })
    Object.defineProperty(document, 'visibilityState', { get: () => state ? 'hidden' : get.call(document) })
  })()`)
  const scroll = (x) => deck.webContents.executeJavaScript(`document.querySelector('.surface').scrollLeft=${x}`)
  const clocks = () =>
    deck.webContents.executeJavaScript(`
      Array.from(document.querySelectorAll('.column > .reload-progress')).slice(0, 2)
        .map(el => ({ interval: el.max, remaining: el.value, paused: el.dataset.paused === 'true' }))
    `)
  await wc.executeJavaScript(`document.body.insertAdjacentHTML('beforeend',
    '<div data-testid="tweetTextarea_0" contenteditable="true">draft</div>')`)
  assert.deepEqual(events, [], 'The visible tile froze before the draft was hidden')
  await scroll(5000)
  await wait(4200)
  assert.deepEqual(events, [], 'Tile froze with an unfinished post')
  await scroll(0)
  await wc.executeJavaScript('document.querySelector("[data-testid=tweetTextarea_0]").remove()')
  await wait(1300)
  assert.equal(await wc.executeJavaScript('document.querySelector("video").paused'), false)
  await scroll(5000)
  await wait(2000)
  await scroll(0)
  await wait(1500)
  assert.deepEqual(events, [], 'Returning during the grace period did not cancel the freeze')
  assert.equal(await wc.executeJavaScript('scrollY'), 420)
  await scroll(5000)
  await wait(1500)
  assert.deepEqual(events, [], 'Tile froze before the grace period ended')
  await until(() => events.includes('freeze'), 'Playing video kept the hidden tile awake')
  const before = await clocks()
  assert.deepEqual(
    before.map((c) => c.interval),
    [120, 90],
  )
  // Both hidden clocks must reach the deck in the same IPC message.
  const shell = deck.webContents
  const send = shell.send
  let together = false
  shell.send = function (channel, ...args) {
    const [updates] = args
    if (channel === 'signal' && Array.isArray(updates)) {
      const keys = updates.filter((s) => s.type === 'timer').map((s) => s.key)
      if (keys.includes(columns[0].id) && keys.includes(columns[1].id)) together = true
    }
    return send.call(this, channel, ...args)
  }
  await until(async () => {
    if (!together) return false
    const current = await clocks()
    return current.length === 2 && current.every((c, i) => c.paused && c.remaining < before[i].remaining)
  }, 'Both frozen columns should count down from a shared clock notification')
  shell.send = send
  await scroll(0)
  await until(() => events.includes('resume'), 'Tile stayed frozen on return')
  await until(() => shown, 'A page that stayed hidden after resuming was not shown again').catch((error) => {
    throw Error(error.message + '\n' + log.join('\n'))
  })
  assert.equal(await wc.executeJavaScript('scrollY'), 420)
  deck.close()
  await until(() => events.length === 3, 'Closed deck did not freeze the retained page')
  assert.deepEqual(events, ['freeze', 'resume', 'freeze'])
  app.emit('second-instance')
  await until(() => events.length === 4, 'Reopening deck did not resume the retained page')
  assert.deepEqual(events, ['freeze', 'resume', 'freeze', 'resume'])
  assert.equal(await wc.executeJavaScript('scrollY'), 420)
  console.log('Tile froze and resumed during video playback and across deck close and restore')
}
setTimeout(() => app.exit(2), 35000)
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e)
    app.exit(1)
  })
