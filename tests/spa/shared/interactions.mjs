import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import { PNG } from 'pngjs'
import { browserSwitches, writeProfile } from '../apps.mjs'
import { buildState, presets } from '../scenarios.mjs'
import { startServer } from '../server.mjs'
import { readSnapshot } from '../snapshot.mjs'
import { Backend } from '../responses.mjs'
import { until } from '../devtools.mjs'
import { setTimeout as wait } from 'node:timers/promises'

const dir = await mkdtemp(process.cwd() + '/.test-spa/interactions-')
const state = buildState({ ...presets.light, notifications: 0 }, 0)
Object.assign(state.prefs, { sharedSpa: true, mediaViewer: true, download: true })
await writeProfile('electron', dir, state, [{ x: 0, y: 0, width: 1280, height: 840 }])
const backend = new Backend()
backend.profilePage = (path) => {
  const name = path.match(/^\/(bench_user\d+)$/i)?.[1]
  if (name)
    return (
      '<main><div data-testid="UserName">@' +
      name +
      '</div><div data-testid="UserDescription">Fixture bio</div><button data-testid="123-follow" aria-label="Follow @' +
      name +
      "\" onclick=\"this.dataset.testid='123-unfollow';this.setAttribute('aria-label','Following @" +
      name +
      '\')">Follow</button></main>'
    )
}
const ops = [],
  live = new Set()
let peak = 0
const server = await startServer(await readSnapshot(), {
  backend,
  delay: 40,
  observeRequest(url, res) {
    const op = url.pathname.split('/').pop()
    if (!['HomeTimeline', 'ListLatestTweetsTimeline', 'ListByRestId'].includes(op)) return
    ops.push(op)
    if (op === 'ListByRestId') return
    live.add(res)
    peak = Math.max(peak, live.size)
    res.once('close', () => live.delete(res))
  },
})
let app
try {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  app = await _electron.launch({
    args: [
      '.',
      '--user-data-dir=' + dir,
      ...browserSwitches(server, 0)
        .slice(0, -1)
        .map((a) => a.replaceAll('"', '')),
    ],
    env,
  })
  await app.evaluate(({ app, dialog, shell, Menu, net, clipboard }) => {
    const root = app.getPath('userData')
    for (const k of ['pictures', 'videos']) app.setPath(k, root)
    globalThis.files = []
    globalThis.fetch = (url, options) => {
      if (new URL(url).hostname !== 'pbs.twimg.com') throw Error('Unexpected download')
      return net.fetch(url, options)
    }
    dialog.showSaveDialog = async (_, o) => ({ canceled: false, filePath: o.defaultPath })
    shell.showItemInFolder = (file) => files.push(file)
    clipboard.writeText = (text) => (globalThis.copied = text)
    Menu.prototype.popup = function () {
      globalThis.popupMenu = this
      this.emit('menu-will-show')
    }
  })
  const run = (code) =>
    app.evaluate(({ webContents }, script) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('https://x.com/i/lists/'))
      if (!wc) return false
      globalThis.sharedWC = wc
      return wc.executeJavaScript(script)
    }, code)
  const ready = (expr, ms = 9000) => until(() => run(expr), expr, ms)
  await ready(
    'window.cols?.().length===3 && cols().every(c=>c.querySelector("article")) && !!cols()[1].querySelector(".deck-enlarge")',
    40000,
  )
  const order = [
    'HomeTimeline',
    'ListLatestTweetsTimeline',
    'ListByRestId',
    'ListLatestTweetsTimeline',
    'ListByRestId',
  ]
  assert.deepEqual(ops, order)
  const tile = '[data-shared-tile="1"] '
  async function mouse(selector, button = 'left') {
    const pos = await ready(
      `(()=>{const el=document.querySelector('${selector}');if(!el)return false; const r=el.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);return el.contains(document.elementFromPoint(x,y))&&{x,y}})()`,
    )
    await app.evaluate(
      (_, { pos, button }) => {
        sharedWC.focus()
        sharedWC.sendInputEvent({ type: 'mouseMove', ...pos })
        if (button)
          for (const type of ['mouseDown', 'mouseUp'])
            sharedWC.sendInputEvent({ type, ...pos, button, clickCount: 1 })
      },
      { pos, button },
    )
  }
  const esc = async () => {
    await app.evaluate(() => {
      for (const type of ['keyDown', 'keyUp']) sharedWC.sendInputEvent({ type, keyCode: 'Escape' })
    })
    await ready('!document.getElementById("deck-media")')
  }
  const file = async (i) =>
    readFile(await until(() => app.evaluate((_, i) => files[i], i), 'saved file ' + i, 12000))
  await mouse(tile + '.deck-enlarge')
  await ready('document.querySelector("#deck-media img")?.naturalWidth>0')
  await mouse('#deck-media button[title="ダウンロード"],#deck-media button[title="Download"]')
  const photo = PNG.sync.read(await file(0))
  assert(photo.width > 50)
  await esc()
  console.log('photo saved', photo.width, photo.height)
  await mouse(tile + '[data-testid=tweetPhoto]')
  await ready('!!document.querySelector("#deck-media img")')
  await esc()
  const link = await run("cols()[1].querySelector('time').closest('a').href")
  await mouse(tile + '[data-testid=tweetPhoto]', 'right')
  await until(() => app.evaluate(() => !!globalThis.popupMenu), 'native menu')
  const copied = await app.evaluate(() => {
    const items = popupMenu.items
    if (!items.some((i) => /画像を保存|Save image/.test(i.label))) throw Error(items.map((i) => i.label))
    items.find((i) => /ポストのリンクをコピー|Copy post link/.test(i.label)).click()
    popupMenu.emit('menu-will-close')
    return copied
  })
  assert.equal(copied, link)
  console.log('native menu link', copied)
  await wait(400)
  await mouse(tile + '[data-testid=User-Name] a', null)
  await ready('document.querySelector(".deck-profile")?.innerText.includes("Fixture bio")')
  assert(
    await run(
      '(()=>{const c=cols()[1].getBoundingClientRect(),r=document.querySelector(".deck-profile").getBoundingClientRect();return c.left<=r.left&&c.right>=r.right})()',
    ),
  )
  await mouse('.deck-profile [data-action=follow]')
  await ready('!!document.querySelector(".deck-profile [data-action=unfollow]")')
  await mouse(tile + '.deck-heading', null)
  await ready('!document.querySelector(".deck-profile")')
  console.log('profile and mock follow OK')
  await run(`(async()=>{
    const box=cols()[1].querySelector('[data-testid=tweetPhoto]')
    const c=document.createElement('canvas');c.width=160;c.height=90
    const ctx=c.getContext('2d')
    ctx.fillStyle='#22cc55'
    const timer=setInterval(()=>ctx.fillRect(0,0,160,90),50)
    const stream=c.captureStream(15)
    const clip=await new Promise(resolve=>{
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm'})
      recorder.ondataavailable=e=>resolve(e.data)
      recorder.start()
      setTimeout(()=>recorder.stop(),1300)
    })
    clearInterval(timer)
    stream.getTracks().forEach(t=>t.stop())
    const video=document.createElement('video')
    video.muted=true;video.loop=true
    video.src=URL.createObjectURL(clip)
    video.style.cssText='width:100%;height:100%'
    const player=document.createElement('div')
    player.dataset.testid='videoPlayer'
    player.append(video)
    box.replaceChildren(player)
    await video.play()
    if(!Number.isFinite(video.duration)){
      video.currentTime=1e6
      await new Promise(r=>video.onseeked=r)
      video.currentTime=0
    }
  })()`)
  await mouse(tile + '.deck-enlarge')
  await ready('document.querySelector("video:popover-open")?.videoWidth===160')
  await mouse('#deck-media button[title*="コマ"],#deck-media button[title="Save frame"]')
  const frame = PNG.sync.read(await file(1))
  assert.equal(frame.width, 160)
  assert(frame.data[1] > 160)
  await mouse('#deck-media button[title*="MP4"]')
  const movie = await file(2)
  assert.equal(movie.toString('ascii', 4, 8), 'ftyp')
  // Decode the file independently of the original player.
  const decoded = await run(`(async()=>{
    const bytes=Uint8Array.from(atob('${movie.toString('base64')}'),c=>c.charCodeAt(0))
    const v=document.createElement('video')
    const url=URL.createObjectURL(new Blob([bytes],{type:'video/mp4'}))
    try{
      return await new Promise((resolve,reject)=>{
        v.onloadeddata=()=>resolve([v.videoWidth,v.videoHeight])
        v.onerror=()=>reject(Error(v.error.message))
        v.src=url
      })
    }finally{URL.revokeObjectURL(url)}
  })()`)
  assert.deepEqual(decoded, [160, 90])
  await esc()
  assert(await run('!document.querySelector("video:popover-open")'))
  console.log('frame and MP4 saved', movie.length)
  assert.deepEqual(ops, order)
  await run('cols()[1].scrollTop=480')
  await ready('cols()[1].scrollTop>300')
  await mouse(tile + '.deck-head-up')
  await ready('cols()[1].scrollTop<=1')
  assert.deepEqual(await run('cols().map(c=>c.scrollTop)'), [0, 0, 0])
  const width = await run('cols()[0].clientWidth')
  const x = await ready('Math.round(document.querySelector(".deck-resize-grip")?.getBoundingClientRect().left+3)')
  assert.equal(await run('document.elementFromPoint(' + x + ',180).className'), 'deck-resize-grip')
  const drag = (type, x) =>
    app.evaluate(
      (_, { type, x }) =>
        sharedWC.sendInputEvent({
          type,
          x,
          y: 180,
          globalX: x + 100,
          globalY: 280,
          button: 'left',
          clickCount: 1,
          modifiers: type === 'mouseMove' ? ['leftButtonDown'] : [],
        }),
      { type, x },
    )
  await drag('mouseDown', x)
  await drag('mouseMove', x + 60)
  await ready('cols()[0].clientWidth>=' + (width + 55))
  await drag('mouseUp', x + 60)
  await ready('cols()[0].clientWidth>=' + (width + 55))
  console.log('column jump and resize', width, await run('cols()[0].clientWidth'))
  assert.deepEqual(ops, order)
  assert.equal(peak, 1)
  console.log('unchanged timeline sequence', ops, 'peak', peak)
} catch (error) {
  if (app)
    console.log(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
  throw error
} finally {
  await app?.close()
  server.close()
}
