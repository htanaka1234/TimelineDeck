const { app, BrowserWindow } = require('electron'),
  fs = require('fs')
const mode = process.argv.at(-1)
app.setPath('userData', process.cwd() + '/profile')
app.disableHardwareAcceleration()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (k, ...v) => process.send([Date.now(), k, ...v])
const native = mode === 'native'
const source = (name) => fs.readFileSync(require('node:path').join(__dirname, name), 'utf8')
const paths = [
  '/home',
  '/search?q=apple&src=typed_query&f=live',
  '/search?q=orange&src=typed_query',
  '/notifications/mentions',
  '/notifications',
  '/i/lists/1000',
  '/i/history',
]
if (native) {
  paths[1] = '/search?q=space%20news&src=typed_query'
  paths[2] = '/search?q=banana&src=typed_query&f=live'
}
async function main() {
  const win = new BrowserWindow({
    show: false,
    width: 2800,
    height: 900,
    useContentSize: true,
    webPreferences: { partition: 'mixed', backgroundThrottling: false },
  })
  const wc = win.webContents,
    net = wc.session.webRequest
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  const run = (code) => wc.executeJavaScript(code, true)
  const until = async (code) => {
    for (let i = 0; i < 140; i++) {
      if (await run(code)) return
      await wait(80)
    }
    throw Error(code)
  }
  wc.on('did-navigate-in-page', (_, url) => log('route', url.slice(13)))
  const deferred = new Set()
  const ops = [
    'HomeTimeline',
    'ListLatestTweetsTimeline',
    'SearchTimeline',
    'NotificationsTimeline',
    'Bookmarks',
  ]
  let busy = false,
    ready = false
  const pending = [],
    live = new Map(),
    following = []
  let admitting = -1,
    resolving = 0
  const idle = () => !busy && !pending.length && !resolving
  async function waitForIdle() {
    const end = Date.now() + 10000
    while (!idle()) {
      if (Date.now() > end) throw Error('timeline drain timeout')
      await wait(15)
    }
  }
  async function drain() {
    if (busy || !pending.length) return
    busy = true
    const { d, next, i } = pending.shift()
    admitting = i
    try {
      if ((i === 3 || i === 4) && !deferred.has(i)) {
        deferred.add(i)
        log('defer', i, await run('__mixed.defer(' + JSON.stringify(i === 3 ? 'mentions' : 'all') + ')'))
      }
      const path = await run(ready ? '__mixed.select(' + i + ')' : 'location.pathname+location.search')
      if (path !== paths[i]) throw Error('wrong route ' + path)
      live.set(d.id, i)
      log('admit', i, d.id, path)
      next({})
      admitting = -1
      for (const start of following.splice(0)) start({})
    } catch (e) {
      log('bad', String(e))
      next({ cancel: true })
      app.exit(1)
    }
  }
  function release(d) {
    if (ready && d.url.endsWith('/last_seen_cursor.json')) {
      const i = d.url.includes('/mentions/') ? 3 : 4
      run('__mixed.ack(' + i + ',' + (d.statusCode === 200) + ')').catch((e) => log('bad', String(e)))
    }
    if (!live.has(d.id)) return
    log('release', live.get(d.id), d.id, d.statusCode)
    if (ready && d.statusCode === 200)
      run('__mixed.received(' + live.get(d.id) + ')').catch((e) => log('bad', String(e)))
    live.delete(d.id)
    busy = false
    drain()
  }
  net.onCompleted(release)
  net.onErrorOccurred(release)
  net.onBeforeRequest((d, next) => {
    const u = new URL(d.url)
    if (!native && u.pathname.endsWith('/last_seen_cursor.json')) {
      const i = u.pathname.includes('/mentions/') ? 3 : 4
      const finish = (ok) => {
        if (!ok) log('blockedRead', i)
        next(ok ? {} : { cancel: true })
      }
      if (!ready) finish(false)
      else run('__mixed.authorizeRead(' + i + ')').then(finish, () => finish(false))
      return
    }
    const op = u.pathname.split('/').pop()
    let i = ops.indexOf(op)
    if (i === 1) i = 5
    if (i === 4) i = 6
    if (!native && ['SearchTimeline', 'NotificationsTimeline'].includes(op)) {
      const vars =
        JSON.parse(u.searchParams.get('variables') || 'null') ??
        JSON.parse(d.uploadData?.[0]?.bytes?.toString() || '{}').variables
      if (op === 'NotificationsTimeline') {
        log('noticeWire', typeof vars, vars?.timeline_type, u.searchParams.get('variables')?.slice(0, 100))
        i = (typeof vars === 'string' ? JSON.parse(vars) : vars).timeline_type === 'Mentions' ? 3 : 4
      } else {
        const key = JSON.stringify([vars.rawQuery, vars.product])
        resolving++
        run('__mixed.resolve(' + key + ')')
          .then((match) => {
            if (!match) {
              log('bad', 'unknown search', key)
              next({ cancel: true })
              return
            }
            const [index, path] = match
            paths[index] = path
            pending.push({ d, next, i: index })
            drain()
          })
          .catch((e) => {
            log('bad', String(e))
            next({ cancel: true })
          })
          .finally(() => {
            resolving--
          })
        return
      }
    }
    if (
      (admitting === 5 && u.pathname.endsWith('/ListByRestId')) ||
      ((admitting === 3 || admitting === 4) && u.pathname.endsWith('/ViewerBadgeCounts'))
    ) {
      following.push(next)
      return
    }
    if (i >= 0 && !native) {
      pending.push({ d, next, i })
      drain()
      return
    }
    if (/\/i\/api\//.test(u.pathname) && !/graphql/.test(u.pathname))
      log('rest', d.method, u.pathname, d.uploadData?.[0]?.bytes?.toString().slice(0, 120))
    next({})
  })
  let recipe
  async function boot() {
    const fast = !!recipe
    ready = false
    deferred.clear()
    await wc.loadURL('https://x.com/home')
    await until("!!document.querySelector('article time')")
    await run('window.__native=' + native + ';window.__deckPaths=' + JSON.stringify(paths))
    await run(source('mixed-ui.js'))
    await run(source('multi-ui.js'))
    if (fast) await run('window.__componentCache=' + JSON.stringify(recipe))
    await run(source('discover.js'))
    log('badge', await run('__mixed.badges()'))
    for (const i of [0, 5, 1, 2, 4, 3, 6]) {
      log('go', i)
      if (i) await run('hist.push(paths[' + i + '])')
      if (fast) {
        const reused =
          i &&
          (await run(`(async()=>{for(let n=0;n<75;n++){
    if(__mixed.rebind(${i}))return true
    await new Promise(r=>setTimeout(r,16))
   }return false})()`))
        if (!reused) await until('!!capture(' + i + ')')
        await waitForIdle()
        log('binding', i, !!reused)
      } else {
        await wait(600)
        await until('!!capture(' + i + ')')
        await wait(300)
      }
      log('capture', i, await run('[rows[' + i + '].id,__mixed.count(),__mixed.detail?.()]'))
    }
    if (!native) {
      if (!fast) {
        recipe = await run('__mixed.recipe()')
        await run("hist.push('/home')")
        await wait(800)
      }
      ready = true
      if (fast) {
        log(
          'buffer',
          await run(`(()=>{
    const owner=chain().find(f=>f.memoizedProps?.list&&f.type?.defaultProps?.preferredOffscreenToViewportRatio>1&&f.stateNode?.render)
    if(!owner||!Number.isFinite(owner.type.defaultProps.minimumOffscreenToViewportRatio))return null
    const type=owner.type,defaults=type.defaultProps
    type.defaultProps={...defaults,preferredOffscreenToViewportRatio:Math.max(.75,defaults.minimumOffscreenToViewportRatio)}
    window.restoreBuffer=()=>{type.defaultProps=defaults;delete window.restoreBuffer}
    return [defaults.preferredOffscreenToViewportRatio,type.defaultProps.preferredOffscreenToViewportRatio]
   })()`),
        )

        await run('mount(true)')
        await until('window.currentRoute===location.pathname&&window.currentQuery===location.search')
        return
      }
      await run('mount()')
      await wait(2000)
    }
  }
  await boot()
  if (!native) {
    await require('./check.cjs')({ run, until, log, wait, wc, paths, boot, mode, idle, waitForIdle })
  }
  await wait(250)
  app.exit()
}
app
  .whenReady()
  .then(main)
  .catch((e) => {
    log('failure', String(e), e.stack)
    setTimeout(() => app.exit(1), 200)
  })
