const { app, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const dir = process.env.DECK_UPDATE_TEST
const portable = process.argv.includes('--zip')
app.setPath('userData', dir)
app.setPath('sessionData', dir)
app.getAppPath = () => dir
app.getVersion = () => '0.0.1-alpha.1'
Object.defineProperty(app, 'isPackaged', { value: true })
Object.defineProperty(process, 'resourcesPath', { value: dir })
process.execPath = path.join(dir, 'Program Files', 'TimelineDeck.exe')
app.on('browser-window-created', (_, win) => {
  win.show = () => {}
})

const version = require('../package.json').version
const name = portable
  ? `TimelineDeck-win32-${process.arch}.zip`
  : `TimelineDeck-Setup-${version}-${process.arch}.exe`
const url = 'https://github.com/owner/app/releases/download/v' + version + '/' + name
const bytes = portable ? fs.readFileSync(path.resolve('out', name)) : Buffer.from('local test installer')
if (portable) {
  app.setPath('downloads', path.join(dir, 'Downloads'))
  shell.showItemInFolder = () => {}
  app.relaunch = ({ execPath }) =>
    fs.writeFileSync(path.join(dir, 'launch.json'), JSON.stringify({ exe: execPath }))
}
const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex')
const asset = { name, browser_download_url: url, digest, size: bytes.length }
global.checks = 0
global.fetch = async (target) => {
  if (target === url) return new Response(bytes)
  if (target !== 'https://api.github.com/repos/owner/app/releases?per_page=20') throw Error(target)
  global.checks++
  return Response.json([{ tag_name: 'v' + version, prerelease: true, draft: false, assets: [asset] }])
}
const schedule = global.setInterval
global.setInterval = (fn, interval, ...args) => {
  if (interval === 6 * 60 * 60 * 1000) global.tick = fn
  return schedule(fn, interval, ...args)
}
const child = require('node:child_process')
const spawn = child.spawn
child.spawn = (exe, args, options) => {
  if (!args?.includes('/UPDATEPID=' + process.pid)) return spawn(exe, args, options)
  fs.writeFileSync(path.join(dir, 'launch.json'), JSON.stringify({ exe, args }))
  const result = new EventEmitter()
  result.unref = () => {}
  setImmediate(() => result.emit('spawn'))
  return result
}
require('../dist/main.cjs')
