import assert from 'node:assert/strict'
import { defaults, initialState, id, makeColumn, register } from '@timelinedeck/core/model'
import { checkActivation } from './activation.mjs'
import { until } from './windows.mjs'

// Use real WebContentsViews. The fixture replaces its entire DOM as X can
// do when bringing virtualized rows back into the viewport.
export async function testTimelineHeads(app, page) {
  const profile = { id: id(), handle: 'heads', name: 'Test', badge: 'T', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.decks[0].pinSidebar = false
  const timeline = makeColumn(profile, 'lists', { ...defaults, refreshSeconds: 0 }, 'https://x.com/i/lists/56789')
  const sibling = makeColumn(profile, 'home', { ...defaults, refreshSeconds: 0 })
  state.decks[0].columns = [timeline, sibling]
  await app.evaluate(({ session, ipcMain }, profile) => {
    const ses = session.fromPartition('persist:deck-' + profile)
    let visits = 0
    globalThis.marks = []
    const watch = (e, type, value) => {
      if (type === 'heads' && e.sender.session === ses && e.sender.getURL().includes('/lists/'))
        globalThis.marks = JSON.parse(value)
    }
    ipcMain.on('guest', watch)
    globalThis.stopWatchingHeads = () => ipcMain.removeListener('guest', watch)
    ses.protocol.handle('https', (req) => {
      const list = new URL(req.url).pathname === '/i/lists/56789'
      const first = list && visits++ ? 9 : 1
      return new Response(
        `<!doctype html><style>html{scroll-behavior:smooth;overflow-anchor:none}body{margin:0}article{height:160px}</style>
        <main data-testid="primaryColumn"></main><script>
        window.render=(n)=>{document.querySelector('main').innerHTML=Array.from({length:15},(_,i)=>
          '<article data-testid="tweet" style="height:'+((n-i)%2===1 && n-i<9?'100vh':'160px')+'"><a style="display:block;height:32px" href="/a/status/'+(100+n-i)+'"><time>post</time></a><div data-testid="tweetText">Sample post</div></article>').join('')}
        window.stops=[]
        document.addEventListener('scroll',()=>stops.push(scrollY))
        render(${first})
        </script>`,
        { headers: { 'content-type': 'text/html' } },
      )
    })
  }, profile.id)
  try {
    assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
    await page.reload()
    await page.waitForSelector('#web-' + timeline.id)
    const current = () => app.evaluate(() => globalThis.marks)
    const guest = (script, url = timeline.url) =>
      app.evaluate(
        (_, [url, script]) => {
          const host = globalThis.testDeck.contentView.children.find(
            (h) => h.getVisible() && h.children[0]?.webContents?.getURL() === url,
          )
          const wc = host?.children[0].webContents
          if (!wc || wc.isLoading()) return null
          return wc.executeJavaScript(script)
        },
        [url, script],
      )
    const head = (n) =>
      until(async () => (await current())[0]?.id === String(100 + n), 'Missing timeline start ' + n)
    const jump = async (key, y) => {
      await guest('stops.length=0')
      await page.keyboard.press(key)
      await until(async () => (await guest('scrollY')) === y, 'Missed ' + key + ' to ' + y)
      await until(() => guest('stops.at(-1)===' + y), 'Scroll event missing')
      assert.deepEqual(await guest('stops.slice()'), [y], 'Unexpected animated scroll')
    }
    const up = 'Control+Shift+ArrowUp',
      down = 'Control+Shift+ArrowDown'
    const buttons = () => guest('["up","down"].map(d=>!!document.querySelector(".deck-head-"+d)?.offsetWidth)')
    await head(1)
    assert.deepEqual(await buttons(), [false, false])
    const height = await guest('innerHeight')
    assert.ok(height > 160)
    const input = async (event) =>
      app.evaluate(
        ({ webContents }, [url, event]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          wc.sendInputEvent({ x: 100, y: 90, ...event })
        },
        [timeline.url, event],
      )
    await guest(
      'addEventListener("wheel",()=>render(2),{once:true});new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))',
    )
    await input({ type: 'mouseWheel', deltaX: 0, deltaY: 120, canScroll: true })
    await head(2)
    assert.deepEqual(
      (await current()).map((h) => h.id),
      ['102', '101'],
    )
    await guest(
      `document.querySelector("main").insertAdjacentHTML('afterbegin','<button style="position:fixed;inset:65px auto auto 5px;width:220px;height:45px;z-index:5" onclick="render(3)">1件のポストを表示</button>')`,
    )
    for (const type of ['mouseDown', 'mouseUp']) await input({ type, button: 'left', clickCount: 1 })
    await head(3)
    assert.deepEqual(
      (await current()).map((h) => h.id),
      ['103', '101'],
      'Short manual batch displaced a saved start',
    )
    await input({ type: 'mouseLeave' })
    await guest("document.documentElement.dispatchEvent(new MouseEvent('mouseleave'))")
    await page.keyboard.press('Home')
    await until(() => guest('scrollY===0'), 'Could not return to the live start')
    // A list header can be taller than a short tile.
    await guest(
      `document.querySelector('main').insertAdjacentHTML('beforebegin','<div id="header" style="height:150vh"></div>')`,
    )
    await until(async () => (await current())[0].y > height, 'Missing header offset')
    await guest('render(4)')
    await head(4)
    await guest('document.querySelector("#header").remove()')
    await until(async () => (await current())[0].y === 0, 'Header offset not removed')
    for (let n = 5; n <= 8; n++) {
      await guest('render(' + n + ')')
      await head(n)
    }
    assert.deepEqual(
      (await current()).map((h) => h.id),
      ['108', '107', '105', '103'],
    )
    assert.deepEqual(await buttons(), [false, true])
    await page.keyboard.press('Control+1')
    await jump(down, 160)
    assert.deepEqual(await buttons(), [true, true])
    await jump(down, height + 320)
    await jump(down, height * 2 + 480)
    assert.deepEqual(await buttons(), [true, false])
    await jump(up, height + 320)
    // A reader's scroll begins with input, which ends the landing correction.
    await guest("window.dispatchEvent(new WheelEvent('wheel'));window.scrollTo({top:230,behavior:'instant'})")
    // The previous scroll event is delivered on the next frame. Drain it
    // before observing the shortcut's own scroll sequence.
    await until(() => guest('stops.at(-1)===230'), 'Manual scroll not delivered')
    await jump(up, 160)
    await jump('Home', 0)
    assert.equal(await guest('scrollY', sibling.url), 0)
    // A delayed media layout changes all older starts without advancing history.
    await guest('document.querySelector("article").style.height="234px"')
    await jump(down, 234)
    await jump('Home', 0)
    // X can scroll by itself while it measures the rows around the landing.
    await guest(`
      document.addEventListener('scroll', () => {
        document.querySelector('article').style.height = '434px'
        window.scrollBy({ top: 100, behavior: 'instant' })
      }, { once: true })
    `)
    await page.keyboard.press(down)
    await until(async () => (await guest('scrollY')) === 434, 'Gave up the landing after X scrolled')
    await until(() => guest('stops.at(-1)===434'), 'Corrected scroll not delivered')
    await jump('Home', 0)
    // X keeps the middle rows mounted for a few frames after a jump to the top.
    const saved = (await current()).map((h) => h.id)
    // Start from an older post. The guest returns a scroll it did not expect to the live start.
    await jump(down, 434)
    await guest(`
      document.querySelector('main').innerHTML = '<div style="height:3000px"></div>' +
        Array.from({ length: 5 }, (_, i) =>
          '<article data-testid="tweet"><a href="/a/status/' + (50 - i) + '"><time>post</time></a></article>').join('')
      window.dispatchEvent(new WheelEvent('wheel'))
      window.scrollTo({ top: 3000, behavior: 'instant' })
    `)
    await until(() => guest('stops.at(-1) > 1000'), 'Manual scroll not delivered')
    await jump('Home', 0)
    await page.waitForTimeout(400)
    assert.deepEqual(
      (await current()).map((h) => h.id),
      saved,
      'Saved a middle row as a timeline start',
    )
    await guest('render(8)')
    await jump(down, 160)
    await jump('Home', 0)
    // A staged F5 replaces the entire Chromium view and retains the last three.
    await page.keyboard.press('F5')
    await head(9)
    assert.deepEqual(
      (await current()).map((h) => h.id),
      ['109', '107', '105', '103'],
    )
    for (const [direction, expected] of [
      ['down', 320],
      ['up', 0],
    ]) {
      const pos = await guest(
        `(()=>{const b=document.querySelector('.deck-head-${direction}').getBoundingClientRect();return [b.x+b.width/2,b.y+b.height/2,innerWidth,innerHeight]})()`,
      )
      const [x, y, width, height] = pos
      assert.ok(Math.abs(x - width / 2) < 1)
      assert.ok(direction === 'up' ? y >= 20 && y < height / 3 : y >= height - 28)
      if (direction === 'up') {
        assert.ok(
          await guest(
            `document.querySelector('.deck-head-up').getBoundingClientRect().bottom <= document.querySelectorAll('[data-testid=tweetText]')[2].getBoundingClientRect().top`,
          ),
        )
        await app.evaluate(
          ({ webContents }, [url, x, y]) => {
            const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
            wc.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
          },
          // Just outside the circle, where the title used to appear while aiming.
          [timeline.url, x + 20, y],
        )
        await page.waitForTimeout(550)
        assert.equal(
          await page.locator('.surface.show-head').count(),
          0,
          'Title covered the approach to the up button',
        )
      }
      await app.evaluate(
        ({ webContents }, [url, x, y]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          for (const type of ['mouseDown', 'mouseUp'])
            wc.sendInputEvent({ type, button: 'left', clickCount: 1, x: Math.round(x), y: Math.round(y) })
        },
        [timeline.url, x, y],
      )
      await until(async () => (await guest('scrollY')) === expected, 'Head button did not jump ' + direction)
    }
    await guest(`
      const list = document.querySelector('main')
      const old = list.firstElementChild
      const older = list.querySelector('a[href$="/107"]').closest('article')
      old.style.height = '100vh'
      list.append(document.createElement('div'))
    `)
    await until(async () => (await current())[1]?.y >= (await guest('innerHeight')), 'Short prior batch')
    await guest(`
      const initial = list.offsetHeight
      render(90)
      list.style.height = initial + innerHeight + 'px'
      list.style.overflow = 'clip'
    `)
    await head(90)
    assert.equal((await current())[1].id, '109')
    await guest(`
      list.style.height = initial + innerHeight * 5 + 'px'
      list.style.position = 'relative'
      list.style.background = 'linear-gradient(blue 100vh, red 100vh 500vh, lime 500vh)'
      document.addEventListener('scroll', () => {
        if (scrollY >= innerHeight * 4 && !old.isConnected && !older.isConnected) {
          old.style.cssText = 'position:absolute;top:500vh;height:160px'
          list.append(old)
          window.scrollBy({ top: 32, behavior: 'instant' })
        }
      })
    `)
    await app.evaluate(({ webContents }, url) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      globalThis.colors = []
      wc.beginFrameSubscription(false, (frame) => {
        const { width, height } = frame.getSize()
        const pixel = frame.crop({ x: width >> 1, y: height >> 1, width: 1, height: 1 })
        globalThis.colors.push(pixel.toBitmap().subarray(0, 3).toString('hex'))
      })
      globalThis.stopColors = () => wc.endFrameSubscription()
    }, timeline.url)
    const clickHead = async (direction) => {
      const [x, y] = await guest(`(() => {
        const b = document.querySelector('.deck-head-${direction}').getBoundingClientRect()
        return [Math.round(b.x+b.width/2), Math.round(b.y+b.height/2)]
      })()`)
      for (const type of ['mouseDown', 'mouseUp']) await input({ type, button: 'left', clickCount: 1, x, y })
    }
    try {
      await until(() => app.evaluate(() => globalThis.colors.includes('ff0000')), 'Missing initial frame', 3000)
      await clickHead('down')
      await until(
        () => guest('old.isConnected && old.getBoundingClientRect().top===0'),
        'Missed virtualized start',
        3000,
      )
      await until(() => app.evaluate(() => globalThis.colors.includes('00ff00')), 'Missing final frame', 3000)
      const colors = await app.evaluate(() => {
        const frames = globalThis.colors
        return [...new Set(frames.slice(frames.indexOf('ff0000')))]
      })
      assert.deepEqual(colors, ['ff0000', '00ff00'], 'Intermediate scroll was visible')
      // Windows can throttle the hidden guest's animation frames if we unsubscribe before the return jumps.
      await guest(`
        list.style.height = '1200vh'
        older.style.cssText = 'position:absolute;top:900vh;height:160px'
        list.append(older)
        let movedTo
        document.addEventListener('scroll', () => {
          if (scrollY >= innerHeight * 8) old.remove()
          if (!old.isConnected && Math.abs(scrollY - movedTo) < innerHeight) {
            old.style.top = movedTo + 'px'
            list.append(old)
          }
        })
      `)
      for (const screens of [7, 3]) {
        await clickHead('down')
        await until(() => guest('older.getBoundingClientRect().top===0 && !old.isConnected'), 'Missed post 107')
        await guest('movedTo = innerHeight * ' + screens)
        await clickHead('up')
        await until(
          () => guest('old.isConnected && old.getBoundingClientRect().top===0'),
          'Missed post 109 on return',
          3000,
        )
      }
    } finally {
      await app.evaluate(() => globalThis.stopColors())
    }
    console.log('Returned to post 109 after it moved in either direction offscreen')
    await jump('Home', 0)
    const original = await guest('performance.timeOrigin')
    const before = await guest('performance.timeOrigin', sibling.url)
    assert.ok(original && before)
    await page.keyboard.press('Control+2')
    await page.waitForSelector('#col-' + sibling.id + '.active')
    for (const type of ['keyDown', 'keyUp']) await input({ type, keyCode: 'F5' })
    await until(async () => {
      try {
        return (await guest('performance.timeOrigin', sibling.url)) > before
      } catch (error) {
        // F5 can dispose the old frame between isLoading() and executeJavaScript().
        if (/Render frame was disposed/.test(String(error))) return false
        throw error
      }
    }, 'F5 did not reload the selected column')
    assert.equal(await guest('performance.timeOrigin'), original, 'F5 replaced the unselected column')
    console.log('F5 reloaded only the selected column')
    if (process.platform === 'win32') await checkActivation(app, page, timeline, sibling, guest)
    console.log('Virtualized start aligned after one click without intermediate frames')
    console.log('Three previous starts, instant Home, centered buttons, reflow and page swaps passed')
  } finally {
    await app.evaluate(() => globalThis.stopWatchingHeads())
  }
}
