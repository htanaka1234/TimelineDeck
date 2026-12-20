const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')
const { app, BrowserWindow } = require('electron')

assert.equal(process.platform, 'linux')
assert.ok(!process.argv.includes('--test-deck'), 'Use the normal Linux window lifecycle')
const dir = fs.mkdtempSync(path.resolve('.test-linux-window-'))
app.commandLine.appendSwitch('user-data-dir', dir)
app.setPath('userData', dir)
app.getAppPath = () => process.cwd()
let closed = false
app.on('will-quit', () => {
  if (!closed) app.exit(1)
  else console.log('Closing the last Linux deck quit the app')
})
require('../dist/main.cjs')

async function run() {
  const { until } = await import('./windows.mjs')
  const deck = () => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('index.html'))
  await until(deck, 'No deck')
  const win = deck()
  const ready = () => win.webContents.executeJavaScript('!!document.querySelector(".app")')
  await until(ready, 'Deck did not render')
  const events = []
  for (const event of ['minimize', 'restore', 'hide', 'show']) win.on(event, () => events.push(event))
  win.minimize()
  if (process.argv.includes('--require-minimize')) {
    await until(() => events.includes('minimize') && win.isMinimized(), 'No minimize notification')
  } else await wait(1000)
  assert.ok(!win.isDestroyed(), 'Minimize closed the deck')
  win.restore()
  win.show()
  await until(() => win.isVisible() && !win.isMinimized(), 'Deck did not return')
  if (events.includes('minimize')) await until(() => events.includes('restore'), 'Missing restore event')
  win.hide()
  await until(() => !win.isVisible(), 'Deck did not hide')
  win.show()
  await until(() => win.isVisible(), 'Deck did not show')
  assert.equal(win, deck())
  assert.ok(await ready())
  console.log('Linux window events', events)
  closed = true
  win.close()
}

setTimeout(() => app.exit(2), 30000)
app
  .whenReady()
  .then(run)
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
