import { executablePath } from './executable.mjs'
// The real Electron views run against two local timelines in an isolated account.
import assert from 'node:assert/strict'
import { _electron } from 'playwright-core'
import {
  clickGuest,
  closePanel,
  paintHiddenWindow,
  panelWindow,
  setIdleSeconds,
  setNumber,
  until,
} from './windows.mjs'
import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { initialState, register, makeColumn, defaults, id, queryUrl, composeUrl } from '@timelinedeck/core/model'
import { testProfileCard } from './profile-card.mjs'
const root = await mkdtemp(path.resolve('.test-wheel-'))
const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const app = await _electron.launch({
  executablePath,
  args: [...(executablePath ? [] : ['.']), '--test-deck', '--user-data-dir=' + root],
  env,
})
try {
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), root)
  await setIdleSeconds(app, 0)
  const page = await app.firstWindow()
  await paintHiddenWindow(app, page)
  await testProfileCard(app, page)
  const profile = { id: id(), handle: 'fixture', name: 'Test', badge: 'T', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.prefs.pinToolbar = false
  state.decks[0].pinSidebar = false
  const make = (url, refreshSeconds = 60) => makeColumn(profile, 'url', { ...defaults, refreshSeconds }, url)
  const list = make('https://x.com/i/lists/12345')
  const live = make(queryUrl('alpha 3', true))
  state.decks[0].columns = [list, live]
  await app.evaluate(({ BrowserWindow, session, ipcMain }, profile) => {
    const win = (globalThis.deckWin = BrowserWindow.getAllWindows()[0])
    win.setContentSize(960, 640)
    globalThis.loads = []
    globalThis.requests = []
    const ses = session.fromPartition('persist:deck-' + profile)
    globalThis.wheelFocus = 0
    ipcMain.on('guest', (e, type) => {
      if (type === 'wheel-focus' && e.sender.session === ses) globalThis.wheelFocus++
    })
    ses.protocol.handle('https', async (req) => {
      const u = new URL(req.url)
      if (u.origin !== 'https://x.com') return new Response('', { status: 403 })
      if (u.searchParams.has('cursor')) {
        globalThis.requests.push(u.pathname.split('/').at(-1))
        if (globalThis.requests.length <= 2) await new Promise((resolve) => setTimeout(resolve, 1150))
        return new Response('New post')
      }
      if (u.pathname.endsWith('/SearchTimeline'))
        return new Response('ok', {
          headers: {
            'X-Rate-Limit-Limit': '50',
            'x-rate-limit-remaining': u.searchParams.get('n'),
            'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + Number(u.searchParams.get('t'))),
          },
        })
      if (u.pathname.endsWith('/HomeLatestTimeline') && u.searchParams.has('slow')) {
        await new Promise((resolve) => {
          globalThis.releaseHome = resolve
        })
        return new Response('ok')
      }
      if (u.pathname.endsWith('/HomeLatestTimeline') || u.pathname === '/fixture/new') return new Response('ok')
      if (u.pathname === '/i/bookmarks' && globalThis.loads.includes(req.url)) {
        await new Promise((resolve) => {
          globalThis.releaseBookmarks = resolve
        })
      }
      globalThis.loads.push(req.url)
      return new Response(
        `<!DOCTYPE html><meta charset="utf-8">
      <style>body{margin:0;background:#ff2600;height:4200px;overflow-anchor:none}article{height:800px;background:#08bb44}</style>
      <main data-testid="primaryColumn">
        <button style="position:fixed;opacity:0" onclick="window.falseClick=true">新しいポストを表示</button>
        <button style="position:fixed;visibility:hidden" onclick="window.falseClick=true">Show new posts</button>
        <article data-testid="tweet"><a href="/fixture/status/999"><time>Start</time></a>
          <div class="sample">更新前の本文です。Timeline</div>
          ${u.pathname.startsWith('/i/lists/') ? '<canvas style="position:fixed;top:30px" width="20" height="20"></canvas>' : ''}
        </article>
      </main>
      <script>
      document.styleSheets[0].insertRule('.sample{position:absolute;top:52px;left:8px;font:17px/28px sans-serif;color:#102337}')
      window.events=[]; window.bottom=false; window.updates=0
      // Simulate X overshooting the new row, then anchoring again on a late media layout.
      window.renderBatch=(text)=>{
        const next=document.createElement('article')
        next.innerHTML='<a href="/fixture/status/1000"><time></time></a>'
        next.querySelector('time').textContent=text
        next.style.height='240px'
        document.querySelector('main').prepend(next)
        scrollTo(0,325)
        window.layingOut=true
        setTimeout(()=>{
          next.style.height='315px'
          scrollTo(0,75)
          window.layingOut=false
        },1050)
      }
      addEventListener('wheel',e=>events.push([e.isTrusted,e.deltaY,Date.now()]),{passive:true})
      addEventListener('scroll',async()=>{
        if(scrollY>=900) {bottom=true; window.ignoreGesture=window.quiet}
        if(scrollY===0 && bottom){
          bottom=false
          if(!window.ignoreGesture){
            const op=location.pathname==='/search'?'SearchTimeline':'ListLatestTweetsTimeline'
            const r=await fetch(location.pathname==='/home'?'/fixture/new':'/i/api/graphql/fixture/'+op+'?cursor=top')
            updates++
            // Mount Home with the first response, before another five-second
            // tick can choose a second wheel gesture while the link is absent.
            if(location.pathname==='/home' && updates===1){
              const link=document.createElement('a')
              link.dataset.testid='AppTabBar_Home_Link'
              link.onclick=()=>{
                const pending=fetch('/i/api/graphql/fixture/HomeLatestTimeline?slow')
                const btn=document.createElement('button')
                btn.textContent='12 件のポストを表示'
                btn.id='intermediate'
                btn.onclick=()=>{window.consumed=true;btn.remove();renderBatch('New post')}
                document.querySelector('main').prepend(btn)
                pending.then(()=>{window.response=true})
              }
              document.body.append(link)
            }
            // Subsequent returns to the top, including a cancelled gesture,
            // have already received this post.
            if(location.pathname!=='/home' && !window.empty && updates===1) renderBatch(await r.text())
          }
        }
      })
      </script>`,
        { headers: { 'content-type': 'text/html' } },
      )
    })
  }, profile.id)
  assert.ok(await page.evaluate((state) => window.deck.capabilities.test.seed(state), state))
  await page.reload()
  await page.waitForSelector('.column .web')
  const guest = (col, expr) =>
    app.evaluate(
      async ({ webContents }, [url, expr]) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
        if (!wc || wc.isLoading()) return null
        return wc.executeJavaScript(expr)
      },
      [col.url, expr],
    )
  const native = (col) =>
    app.evaluate(({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      const host = deckWin.contentView.children.find((v) => v.children[0]?.webContents === wc)
      if (!host) return null
      return { id: wc.id, visible: host.getVisible(), x: host.getBounds().x }
    }, col.url)
  // Repeat the capture request without waiting another minute for each interruption.
  const fire = (col) =>
    app.evaluate(({ ipcMain, webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      ipcMain.emit('guest', { sender: wc, senderFrame: wc.mainFrame }, 'incremental-dom', 'capture')
    }, col.url)
  await until(() => guest(live, 'typeof events!=="undefined"'), 'Missing fixture')
  await page.waitForSelector('.app.quiet')
  const bar = (col) => page.locator('#col-' + col.id + ' .reload-progress')
  for (const col of [list, live]) {
    const head = page.locator('#col-' + col.id + ' .col-head')
    await until(async () => (await bar(col).getAttribute('data-paused')) === 'false', 'Countdown did not start')
    assert.equal(await head.locator('.auto-status, .enable-refresh').count(), 0)
    assert.equal(await head.locator('.head-actions > :not(button)').count(), 0)
  }

  const mask = (col) => page.locator('#web-' + col.id + ' .refresh-still')
  const covered = (col) => guest(col, '!!document.querySelector("[data-deck-cover]")')
  const textPixels = (col) =>
    app.evaluate(async ({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      const image = await wc.capturePage({ x: 5, y: 45, width: 200, height: 42 })
      const pixels = image.toBitmap()
      if (new Set(pixels).size <= 4) throw new Error('No text pixels in the sampled area')
      return image.toPNG().toString('base64')
    }, col.url)
  const waitDown = (col, ms) => until(() => guest(col, 'scrollY>=900'), 'No wheel on ' + col.url, ms)
  const restored = (col) =>
    until(
      async () => (await native(col))?.x > 0 && !(await mask(col).count()) && !(await covered(col)),
      'Column stayed covered',
    )
  const checkRefreshing = async (col, label) => {
    await until(async () => (await bar(col).getAttribute('title')) === label, `Expected ${label} on ${col.url}`)
    assert.equal(await bar(col).evaluate((el) => el.value), 0)
    assert.equal(await bar(col).getAttribute('data-checking'), String(label === '新着を確認中'))
    assert.ok(await bar(col).evaluate((el) => el.matches(':indeterminate')), 'No activity bar during refresh')
  }
  const revealAtTop = async (col) => {
    await until(() => guest(col, '!!window.layingOut'), 'No incoming batch on ' + col.url)
    if (col === list) {
      assert.ok((await native(col)).x < 0, 'Intermediate layout was exposed')
      assert.equal(await mask(col).count(), 1)
    } else {
      assert.equal(await covered(col), true)
      assert.equal(await mask(col).count(), 0)
    }
    await checkRefreshing(col, '読み込み中')
    await restored(col)
    await until(
      () => guest(col, '!!document.querySelector(".deck-head-down")?.offsetWidth'),
      'Missing previous start after refresh',
    )
    await until(() => bar(col).evaluate((el) => el.value > 0), 'Refresh clock did not restart after the reveal')
    assert.deepEqual(await guest(col, '[layingOut,scrollY,document.querySelector("time").textContent]'), [
      false,
      0,
      'New post',
    ])
  }

  await guest(live, 'window.scrollTo(0,160)')
  await until(() => guest(live, '!!document.querySelector(".deck-head-up")?.offsetWidth'), 'Missing up button')
  const x = await guest(live, 'Math.round(innerWidth/2)')
  await clickGuest(app, live.url, '.deck-head-up', { x, y: 20 })
  await until(
    () => guest(live, 'scrollY===0 && !document.querySelector(".deck-head-up").offsetWidth'),
    'Jump failed',
  )
  await guest(live, "document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))")
  await until(async () => (await bar(live).getAttribute('data-paused')) === 'false', 'Refresh still paused')
  await guest(
    live,
    `window.addEventListener('scroll', function checkButton() {
      if (scrollY < 900) return
      window.upDuringRefresh = !!document.querySelector('.deck-head-up').offsetWidth
      window.removeEventListener('scroll', checkButton)
    })`,
  )

  // A completed text selection must not block the next real one-minute refresh.
  const beforeRefresh = await Promise.all([list, live].map((col) => native(col)))
  // The window can still hold the frame from before the jump, without the text.
  let originalText
  await until(async () => (originalText = await textPixels(live).catch(() => '')), 'The text did not paint')
  assert.equal(
    await guest(
      list,
      'getSelection().selectAllChildren(document.querySelector("article time"));getSelection().toString()',
    ),
    'Start',
  )
  await Promise.all(
    [list, live].map(async (col) => {
      await waitDown(col, 80000)
      if (col === list) {
        await page.keyboard.down('Control')
        await page.waitForSelector('.tile-number')
      }
      const during = await native(col)
      assert.ok(during.visible)
      assert.equal(await guest(col, 'document.visibilityState'), 'visible')
      if (col === live) {
        await until(
          () => guest(live, 'window.upDuringRefresh === false'),
          'Refresh scroll exposed the jump button',
        )
        assert.ok(during.x > 0)
        assert.equal(await covered(col), true)
        assert.equal(await guest(col, 'document.querySelectorAll("article").length'), 1)
        assert.ok((await textPixels(col)) === originalText, 'Text changed under the DOM cover')
      } else {
        assert.ok(during.x < 0)
        assert.deepEqual(
          await mask(col).evaluate((img) => {
            const ctx = document.createElement('canvas').getContext('2d')
            ctx.drawImage(img, 0, 0)
            return Array.from(ctx.getImageData(100, 100, 1, 1).data)
          }),
          [8, 187, 68, 255],
        )
      }
      await revealAtTop(col)
      const events = await guest(col, 'events')
      assert.equal(await guest(col, '!!window.falseClick'), false, 'A hidden notice consumed a refresh')
      assert.deepEqual(
        events.map(([trusted, dy]) => [trusted, dy]),
        [
          [true, 980],
          [true, -1150],
        ],
      )
      assert.ok(events[1][2] - events[0][2] >= 1650)
      assert.equal(await guest(col, 'scrollY'), 0)
    }),
  )
  for (const col of [list, live]) {
    await until(
      () => guest(col, 'updates===1 && document.querySelector("time").textContent==="New post" && scrollY===0'),
      'No fresh post on ' + col.url,
    )
  }
  assert.deepEqual(await app.evaluate(() => requests.sort()), ['ListLatestTweetsTimeline', 'SearchTimeline'])
  assert.equal(await page.locator('.tile-number').count(), 2)
  await page.keyboard.up('Control')
  await page.waitForSelector('.tile-number, .rail-number', { state: 'detached' })
  for (const col of [list, live])
    await until(() => guest(col, '!document.querySelector(".deck-tile-number")'), 'Ctrl survived refresh')
  assert.deepEqual(await Promise.all([list, live].map((col) => native(col))), beforeRefresh)
  assert.deepEqual(await app.evaluate(() => loads.sort()), [list.url, live.url].sort())
  assert.equal(await app.evaluate(() => globalThis.wheelFocus), 0, 'Automatic pulls tried to activate the deck')
  console.log('Search preserved text pixels and the selected list text used the image fallback')

  // A user entering the column or minimizing the window cancels the pending upward input.
  await guest(list, 'getSelection().removeAllRanges()')
  await fire(list)
  await waitDown(list)
  assert.equal(await mask(list).count(), 1, 'Visible canvas lost its image fallback')
  // Simulate a late response growing the content above the post while the column is covered.
  await guest(list, 'document.querySelector("article").style.marginTop="120px"')
  const bounds = await mask(list).boundingBox()
  await page.mouse.move(bounds.x + 50, bounds.y + 120)
  await restored(list)
  assert.deepEqual(
    await guest(list, '[scrollY,document.querySelector("article").getBoundingClientRect().top]'),
    [120, 0],
  )
  assert.equal(
    await guest(list, 'document.querySelector(".deck-head-up").offsetWidth'),
    0,
    'Layout shift exposed the jump button',
  )
  await page.mouse.move(610, 12)
  await guest(list, 'window.scrollTo(0,0)')
  const previousText = await textPixels(live)
  await guest(live, 'document.styleSheets[0].insertRule(".sample{color:#ffffff!important}")')
  await until(async () => (await textPixels(live)) !== previousText, 'CSSOM change did not paint')
  const updatedText = await textPixels(live)
  await fire(list)
  await fire(live)
  await Promise.all([waitDown(list), waitDown(live)])
  assert.equal(await covered(live), true)
  assert.ok((await textPixels(live)) === updatedText, 'Second cover lost the CSSOM change')
  await app.evaluate(() => {
    deckWin.emit('minimize')
  })
  await Promise.all([restored(list), restored(live)])
  await wait(2100)
  assert.deepEqual(await guest(live, '[scrollY,events.map(e=>e[1])]'), [0, [980, -1150, 980]])
  assert.deepEqual(await guest(list, '[scrollY,events.map(e=>e[1])]'), [0, [980, -1150, 980, 980]])
  await app.evaluate(() => {
    deckWin.emit('restore')
  })
  await guest(list, 'window.scrollTo(0,350)')
  await page.waitForSelector('#col-' + list.id + ' .reload-progress[data-paused=true]', {
    state: 'attached',
    timeout: 5000,
  })
  await fire(list)
  await wait(2400)
  assert.deepEqual(await guest(list, '[scrollY,events.length]'), [350, 4])
  assert.equal(await mask(list).count(), 0)
  assert.equal(await app.evaluate(() => loads.length), 2)

  await guest(list, 'window.scrollTo(0,0)')
  // Focusing a field below the fold must not introduce a separate pause for reading older posts.
  const pauses = () =>
    page.locator('.column > .reload-progress').evaluateAll((els) => els.map((el) => el.dataset.paused).join())
  await until(async () => (await pauses()) === 'false,false', 'Returning to the top did not resume refresh')
  await guest(live, 'document.body.appendChild(document.createElement("textarea")).focus({preventScroll:true})')
  await until(async () => (await pauses()) === 'true,true', 'Editing did not pause both columns')
  await fire(list)
  await wait(2100)
  assert.equal(await guest(list, 'events.length'), 4)
  await guest(live, 'document.querySelector("textarea").remove()')
  await until(async () => (await pauses()) === 'false,false', 'Editing did not resume both columns')

  // Scroll the captured frame before the pointer enters the live timeline.
  const beforeWheel = await guest(list, 'document.querySelector("article").getBoundingClientRect().top')
  await fire(list)
  await waitDown(list)
  await guest(list, 'document.querySelector("article").style.marginTop="200px"')
  await app.evaluate(
    (_, box) => {
      deckWin.webContents.sendInputEvent({
        type: 'mouseWheel',
        x: Math.round(box.x + 50),
        y: Math.round(box.y + 120),
        deltaX: 0,
        deltaY: -120,
        canScroll: true,
        hasPreciseScrollingDeltas: true,
      })
    },
    await mask(list).boundingBox(),
  )
  await restored(list)
  await guest(list, 'document.querySelector("article").style.marginTop="275px";window.scrollTo(0,75)')
  await wait(1300)
  const afterWheel = await guest(list, 'document.querySelector("article").getBoundingClientRect().top')
  assert.equal(beforeWheel - afterWheel, 120, 'Refresh lost the wheel input on the captured frame')
  await guest(list, 'window.scrollTo(0,0)')

  const old = await native(live)
  await page.evaluate((key) => window.deck.command(key, 'reload'), live.id)
  await until(
    () => app.evaluate(({ webContents }, id) => !webContents.fromId(id), old.id),
    'Manual reload did not replace the page',
  )
  assert.equal(await app.evaluate(() => loads.at(-1)), live.url)
  console.log('Pointer, minimize, editing, reading position and manual reload passed')

  // A silent gesture is not a failed page. A matching request (even with
  // zero new posts) resets only that column's count of missed updates.
  await until(() => guest(live, 'typeof events!=="undefined"'), 'Search not ready')
  const start = await native(live)
  async function attempt(quiet) {
    const updates = await guest(live, 'window.empty=true; window.quiet=' + quiet + '; updates')
    await fire(live)
    await waitDown(live)
    await restored(live)
    await until(
      () => guest(live, '!bottom && scrollY===0 && updates===' + (updates + Number(!quiet))),
      'Search did not process the final scroll event',
    )
    assert.equal((await native(live)).id, start.id)
  }
  await attempt(true)
  await attempt(false)
  await attempt(true)
  await guest(list, 'fetch("/i/api/graphql/fixture/SearchTimeline?cursor=other").then(r=>r.text())')
  await attempt(true)
  await fire(live)
  await until(
    () => app.evaluate(({ webContents }, id) => !webContents.fromId(id), start.id),
    'Repeated silent gestures did not start recovery',
  )
  console.log('Quiet and empty responses distinguished, stalled search recovered on a later interval')
  // Exercise real Home startup without a navigation link and delayed X scroll anchoring.
  const home = make('https://x.com/home', 8)
  const slow = make(queryUrl('another search', true), 120)
  // Start this phase with fresh timers. Reusing the first pair of column
  // IDs could start a second minute-long cycle mid-way through the hover check.
  list.id = id()
  live.id = id()
  const homeSeconds = home.refreshSeconds
  state.decks[0].columns = [list, live, slow, home]
  await app.evaluate(() => {
    deckWin.setContentSize(1320, 640)
  })
  assert.ok(await page.evaluate((state) => window.deck.capabilities.test.seed(state), state))
  await page.reload()
  await page.waitForSelector('#web-' + home.id)
  await until(
    () => guest(home, 'window.updates===1 && scrollY===0'),
    'Home did not fetch at the initial position',
    16000,
  )
  // Verify each Home action separately before exercising unsolicited insertions.
  await until(() => guest(home, '!!document.querySelector("#intermediate")'), 'No delayed notice', 16000)
  assert.deepEqual(
    await guest(
      home,
      '[getComputedStyle(document.querySelector("#intermediate")).clipPath,document.querySelector("article").getBoundingClientRect().top]',
    ),
    ['inset(100%)', 0],
  )
  // Hold the response through the assertion. The timing of the test process
  // relative to the renderer must not decide which frame we sample.
  await until(() => app.evaluate(() => !!globalThis.releaseHome), 'Home did not start its slow request')
  await wait(10000)
  await checkRefreshing(home, '新着を確認中')
  assert.equal(await covered(home), true, 'Slow update lost the original frame before the response')
  assert.ok((await native(home)).x > 0)
  await app.evaluate(() => globalThis.releaseHome())
  await revealAtTop(home)
  assert.equal(await guest(home, '!!window.consumed && !!window.response'), true)
  console.log('Slow Home fetch kept the original frame through the new-post prompt and layout')
  assert.equal(await guest(home, 'events.length'), 2, 'Home link caused a duplicate wheel request')
  await guest(
    home,
    'void (document.querySelector("a[data-testid=AppTabBar_Home_Link]").onclick=()=>history.replaceState({}, "", "/home"))',
  )
  await until(
    () => guest(home, 'events.length>=4 && scrollY===0'),
    'Inactive Home link suppressed fallback',
    15000,
  )
  await guest(
    home,
    'void (document.querySelector("a[data-testid=AppTabBar_Home_Link]").onclick=()=>fetch("/i/api/graphql/fixture/HomeLatestTimeline"))',
  )
  await restored(home)
  const insert = (col, delayed = false) =>
    guest(
      col,
      `(() => {
    const next=document.createElement("article")
    next.innerHTML='<a href="/fixture/status/'+Date.now()+'"><time>New</time></a>'
    next.style.height='170px'
    document.querySelector('main').prepend(next)
    const anchor=()=>window.scrollBy(0,170)
    if(${delayed}) queueMicrotask(anchor)
    else anchor()
  })()`,
    )
  for (const col of [list, live, home]) await insert(col)
  for (const col of [list, live, home]) {
    await until(
      () => guest(col, 'scrollY===0 && document.querySelector("article time").textContent==="New"'),
      'New post not at top on ' + col.url,
    )
  }
  await guest(list, 'document.documentElement.dispatchEvent(new MouseEvent("mouseenter"))')
  // Let the observer anchor the post first, then simulate X applying
  // the same offset again in a separate microtask.
  await insert(list, true)
  await wait(1300)
  assert.deepEqual(
    await guest(list, '[scrollY,document.querySelectorAll("article")[1].getBoundingClientRect().top]'),
    [170, 0],
  )
  await guest(list, 'document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))')
  await until(() => guest(list, 'scrollY===0'), 'List did not catch up after hover')
  await guest(
    live,
    `(() => {
    const btn=document.createElement('button')
    btn.textContent="3 件のポストを表示"
    // The click can come before the next frame. A removed button has no computed style.
    const sample=()=>{window.noticePaint??=[getComputedStyle(btn).clipPath,document.querySelector('article').getBoundingClientRect().top]}
    btn.onclick=()=>{sample();window.opened=true;btn.remove()}
    document.querySelector('main').prepend(btn)
    requestAnimationFrame(sample)
  })()`,
  )
  await until(() => guest(live, '!!window.opened && scrollY===0'), 'Search did not reveal the new-post notice')
  await restored(live)
  assert.deepEqual(await guest(live, 'window.noticePaint'), ['inset(100%)', 0])
  console.log('Home startup, fallback, delayed insertions, notice and hover handling passed')

  // X first compensates part of a batch, then recomputes the height again
  // after the initial top correction. Both offsets must be cleared.
  for (const col of [home, list, live]) {
    await guest(
      col,
      `(() => {
      const row=document.createElement('article')
      row.innerHTML='<a href="/fixture/status/2000"><time>Batch</time></a>'
      row.style.height='420px'
      document.querySelector('main').prepend(row)
      scrollTo(0,220)
      setTimeout(()=>{row.style.height='525px';scrollTo(0,105);window.reflowed=true},1300)
    })()`,
    )
  }
  for (const col of [home, list, live]) {
    await until(
      () => guest(col, 'window.reflowed && scrollY===0 && document.querySelector("time").textContent==="Batch"'),
      'Partial jump after reflow on ' + col.url,
      4500,
    )
  }
  await guest(live, 'window.dispatchEvent(new WheelEvent("wheel",{deltaY:150}));scrollTo(0,150)')
  await wait(1300)
  assert.equal(await guest(live, 'scrollY'), 150, 'Follow-up correction undid a reader scroll')
  await guest(live, 'scrollTo(0,0)')
  console.log('Home, list and search reached the top after delayed reflow and respected reader input')

  // The latest searches share a small budget. The other operations keep their own intervals.
  const rates = () => page.locator('.column > .reload-progress').evaluateAll((els) => els.map((el) => el.max))
  const sample = async (remaining, seconds) =>
    guest(
      live,
      `fetch("/i/api/graphql/fixture/SearchTimeline?n=${remaining}&t=${seconds}")
        .then(async r => { await r.text(); return Number(r.headers.get("x-rate-limit-reset")) })`,
    )
  await sample(27, 120)
  await until(async () => {
    const [a, b, c, d] = await rates()
    return a === 60 && d === homeSeconds && b >= 87 && b <= 92 && Math.abs(c - 2 * b) <= 1
  }, 'Search refresh intervals did not scale proportionally')
  const reset = await sample(25, 130)
  // A paused interval and a quota wait both show m:ss. Check the server's deadline on both searches.
  const waitingForReset = (col) =>
    bar(col).evaluate((el, reset) => {
      const time = /(\d+):([0-5]\d)$/.exec(el.title)
      if (el.dataset.paused !== 'true' || !time || el.getAttribute('aria-valuetext') !== el.title) return false
      const seconds = Number(time[1]) * 60 + Number(time[2])
      return Math.abs(seconds - (reset - Date.now() / 1000)) <= 2
    }, reset)
  await until(
    async () => (await waitingForReset(live)) && (await waitingForReset(slow)),
    'Search tiles did not count down to the quota reset',
  )
  assert.equal(await bar(list).getAttribute('data-paused'), 'false')
  await sample(40, 240)
  await until(
    async () =>
      (await rates()).join() === [60, 60, 120, homeSeconds].join() &&
      (await bar(live).getAttribute('data-paused')) === 'false',
    'Configured intervals did not return',
  )
  console.log('Observed rate headers, proportional pacing, independent operations and recovery passed')

  const checkAll = (paused) =>
    until(
      async () =>
        page
          .locator('.column > .reload-progress')
          .evaluateAll(
            (bars, paused) =>
              bars.length === 4 &&
              bars.every((b) => b.dataset.paused === String(paused) && b.title.includes('無操作') === paused),
            paused,
          ),
      paused ? 'Expected all timelines to pause for inactivity' : 'Expected all timelines to resume',
    )
  const read = () =>
    guest(
      list,
      'fetch("/i/api/graphql/fixture/ListLatestTweetsTimeline?cursor=probe").then(r=>r.text()).catch(()=>"paused")',
    )
  await setIdleSeconds(app, 3599)
  await wait(1300)
  await checkAll(false)
  await setIdleSeconds(app, 3600)
  await checkAll(true)
  assert.equal(await page.locator('.col-head .auto-status[data-state=idle]').count(), 4)
  const pausedHead = page.locator('#col-' + list.id + ' .col-head')
  const title = await pausedHead.locator('.col-title').boundingBox()
  const pause = await pausedHead.locator('.auto-status .lucide-pause').boundingBox()
  const gap = pause.x - title.x - title.width
  assert.ok(gap >= 0 && gap <= 10, 'Pause indicator should sit next to the column title')
  assert.equal(await read(), 'paused')
  const beforeIdle = await guest(list, 'events.length')
  const remaining = Number(await bar(list).getAttribute('value'))
  await fire(list)
  await wait(1500)
  assert.equal(await guest(list, 'events.length'), beforeIdle)
  await until(async () => {
    const value = Number(await bar(list).getAttribute('value'))
    return remaining <= 5 ? value === remaining : value < remaining && value >= 5
  }, 'Idle time did not count down to the five-second hold')
  await page.reload()
  await page.waitForSelector('.col-head .auto-status[data-state=idle]', { state: 'attached' })
  await checkAll(true)
  await app.evaluate(() => {
    deckWin.emit('minimize')
  })
  await setIdleSeconds(app, 0)
  await wait(1300)
  assert.equal(await read(), 'paused', 'Input cannot override minimization')
  await app.evaluate(() => {
    deckWin.emit('restore')
  })
  await checkAll(false)
  assert.equal(await page.locator('.col-head .auto-status').count(), 0)
  assert.equal(await read(), 'New post')
  await page.keyboard.press('F9')
  await page.getByRole('button', { name: '設定', exact: true }).first().click()
  const settings = await panelWindow(app, 'settings')
  await settings.getByRole('button', { name: '更新と通信', exact: true }).click()
  const idleField = settings.locator('#idle-minutes')
  assert.equal(await idleField.inputValue(), '60')
  await setNumber(idleField, 1)
  await setIdleSeconds(app, 60)
  await checkAll(true)
  await setIdleSeconds(app, 0)
  await checkAll(false)
  await setIdleSeconds(app, 120)
  await checkAll(true)
  await setNumber(idleField, 0)
  await checkAll(false)
  await wait(1300)
  assert.equal(await read(), 'New post')
  await closePanel(app, '閉じる', 'settings')
  await page.reload()
  await checkAll(false)
  assert.equal((await page.evaluate(() => window.deck.boot())).state.prefs.idleMinutes, 0)
  console.log('Idle timeout, system-wide input, overlapping pauses and disabling the timer passed')

  // A refresh without new posts must never claim to load any. Use a new column,
  // so that the wait cannot move the minute-long cycles of the earlier ones.
  const unchanged = make('https://x.com/i/lists/67890', 5)
  state.decks[0].columns = [unchanged]
  assert.ok(await page.evaluate((state) => window.deck.capabilities.test.seed(state), state))
  await page.reload()
  await until(() => guest(unchanged, 'typeof events!=="undefined"'), 'Unchanged list not ready')
  await guest(unchanged, 'window.empty=true')
  await until(() => bar(unchanged).evaluate((el) => el.value > 0), 'Unchanged list has no countdown')
  await bar(unchanged).evaluate((el) => {
    window.labels = []
    new MutationObserver(() => window.labels.push(el.title)).observe(el, { attributeFilter: ['title'] })
  })
  await checkRefreshing(unchanged, '新着を確認中')
  await until(() => bar(unchanged).evaluate((el) => el.value > 0), 'Unchanged list did not finish its refresh')
  assert.equal(await guest(unchanged, 'updates'), 1)
  const labels = await page.evaluate(() => window.labels)
  assert.ok(!labels.includes('読み込み中'), 'An empty refresh was shown as loading: ' + labels)
  console.log('A refresh without new posts stayed in the checking state')

  // A staged reload keeps the activity bar moving even after the
  // network response arrives, until the reader lets the new page appear.
  const saved = make('https://x.com/i/bookmarks', 5)
  state.decks[0].columns = [saved]
  state.decks[0].pinSidebar = true
  assert.ok(await page.evaluate((state) => window.deck.capabilities.test.seed(state), state))
  await page.reload()
  await page.waitForSelector('#web-' + saved.id)
  await until(() => guest(saved, '!!document.body'), 'Bookmarks not ready')
  const original = await native(saved)
  await page.keyboard.press('Control+n')
  const compose = await panelWindow(app, 'compose')
  await until(() => guest({ url: composeUrl }, '!!document.body'), 'Composer not ready')
  await guest(
    { url: composeUrl },
    'document.body.append(document.createElement("textarea")); document.querySelector("textarea").focus()',
  )
  await until(() => app.evaluate(() => !!globalThis.releaseBookmarks), 'No automatic reload during composition')
  await until(() => bar(saved).evaluate((el) => el.value === 0), 'Missing refresh status during staged reload')
  const rail = page.locator('.rail-column .reload-progress')
  await checkRefreshing(saved, '読み込み中')
  const frames = new Set()
  await until(async () => {
    frames.add((await bar(saved).screenshot({ animations: 'allow' })).toString('base64'))
    return frames.size > 2
  }, 'The activity bar did not move during refresh')
  const point = (event) =>
    app.evaluate(
      ({ webContents }, [id, event]) =>
        webContents
          .fromId(id)
          .executeJavaScript(`document.documentElement.dispatchEvent(new MouseEvent("${event}"))`),
      [original.id, event],
    )
  await point('mouseenter')
  await app.evaluate(() => {
    globalThis.releaseBookmarks()
  })
  await wait(1800)
  assert.ok(await app.evaluate(({ webContents }, id) => !!webContents.fromId(id), original.id))
  await checkRefreshing(saved, '読み込み中')
  assert.equal(await rail.evaluate((el) => el.value), 0)
  await point('mouseleave')
  await until(
    () => app.evaluate(({ webContents }, id) => !webContents.fromId(id), original.id),
    'No visible handoff after hover',
  )
  await until(() => bar(saved).evaluate((el) => el.value > 0), 'Clock did not restart after reload')
  assert.equal(
    await bar(saved).evaluate((el) => el.matches(':indeterminate')),
    false,
    'Activity bar outlasted refresh',
  )
  assert.ok(await rail.evaluate((el) => el.value > 0))
  assert.equal(compose.isClosed(), false)
  console.log('A complete reload during composition restarted both clocks only after the visible handoff')
} catch (error) {
  console.log(await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
  throw error
} finally {
  await app.close()
}
