import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { PNG } from 'pngjs'

export async function testMedia(app, guest, until) {
  const inspect = (code) => guest('home', code)
  const page = await app.firstWindow()
  async function hoverDuringMedia() {
    const view = page.locator('.column.expanded .web')
    await view.waitFor()
    const box = await view.boundingBox()
    await page.mouse.move(box.x + 80, box.y + 22)
    await page.waitForTimeout(430)
    assert.equal(await page.locator('.surface.show-head').count(), 0)
    assert.equal(await page.locator('.col-head:visible').count(), 0)
    assert.deepEqual(await view.locator('.web-clip').boundingBox(), box)
    await page.mouse.move(box.x + 80, box.y + 250)
  }
  const timeline = 'fetch("/i/api/graphql/demo/HomeLatestTimeline").then(r=>r.text()).catch(()=>"paused")'
  const width = await inspect('innerWidth')
  async function centered(selector, count) {
    const offsets = await inspect(`Array.from(document.querySelectorAll('${selector}'), button => {
      const box = button.getBoundingClientRect()
      const icon = button.querySelector('path').getBoundingClientRect()
      return [icon.width,icon.height,(icon.left+icon.right-box.left-box.right)/2,(icon.top+icon.bottom-box.top-box.bottom)/2]
    })`)
    assert.equal(offsets.length, count)
    for (const [width, height, dx, dy] of offsets)
      assert.ok(
        width > 0 && height > 0 && Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5,
        'Off-center media icon: ' + [dx, dy],
      )
  }
  async function input(selector, key, path = 'home') {
    await app.evaluate(
      async ({ webContents }, [selector, key, path]) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/' + path)
        if (key) {
          for (const type of ['keyDown', 'keyUp']) wc.sendInputEvent({ type, keyCode: key })
          return
        }
        const pos = await wc.executeJavaScript(`(() => {
        const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()
        return {x:Math.floor(r.left+r.width/2),y:Math.floor(r.top+r.height/2)}
      })()`)
        for (const type of ['mouseDown', 'mouseUp'])
          wc.sendInputEvent({ type, ...pos, button: 'left', clickCount: 1 })
      },
      [selector, key, path],
    )
  }
  const current = async (number, total, selector) =>
    until(
      () =>
        inspect(`document.querySelector('#deck-media output')?.textContent === '${number} / ${total}' &&
       !!document.querySelector('${selector}')`),
      'Gallery did not display ' + number + '/' + total + ' ' + selector,
    )
  async function videoFrame(number, total = 4) {
    await current(number, total, 'article video[controls]:popover-open')
    await until(
      () =>
        inspect(`(() => {
      const v = document.querySelector('article video:popover-open')
      const r = v?.getBoundingClientRect()
      return v && !v.paused && v.readyState >= 2 && r.width === innerWidth && r.height === innerHeight &&
        document.elementFromPoint(innerWidth/2, innerHeight/2) === v
    })()`),
      'Player lost its stream or was obscured',
    )
    await until(
      () =>
        app.evaluate(async ({ webContents }) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
          const image = await wc.capturePage()
          const { width, height } = image.getSize()
          const pixel = image
            .crop({ x: Math.floor(width / 2), y: Math.floor(height / 2), width: 1, height: 1 })
            .toBitmap()
          return pixel[1] > 150 && pixel[0] < 130 && pixel[2] < 100
        }),
      'Video frame was not painted in the enlarged player',
    )
  }
  const close = async () => {
    await input('#deck-media button[aria-label="閉じる"]')
    await until(() => inspect('!document.querySelector("#deck-media")'), 'Gallery did not close')
    await until(
      () =>
        inspect(
          `innerWidth===${width} && Math.abs(document.querySelector("article").getBoundingClientRect().top-window.originalTop)<1`,
        ),
      'Timeline position was not restored',
    )
    assert.equal(await inspect(timeline), 'ok')
  }
  await inspect(`(() => {
    const first = document.querySelector('article [data-testid=tweetPhoto]')
    first.style.cssText = 'position:relative;display:inline-block;width:110px;height:85px'
    first.id='first'
    first.querySelector('img').alt='first'
    function photo(id) {
      const box=first.cloneNode(true)
      box.querySelector('.deck-enlarge')?.remove()
      box.id=id
      box.querySelector('img').alt=id
      return box
    }
    const quote = document.createElement('div')
    quote.dataset.testid='quoteTweet'
    quote.append(photo('quoted'))
    const second=photo('second')
    second.style.cssText='position:absolute;inset:0;z-index:0;overflow:hidden;transform:translateZ(0);filter:brightness(1)'
    const frame=document.createElement('div')
    frame.id='photo-frame'
    frame.style.cssText='position:relative;display:inline-block;width:110px;height:60px'
    frame.innerHTML='<div style="position:relative;height:100%;z-index:0">'+
      '<a href="/demo/status/123/photo/2" style="position:relative;display:block;height:100%;z-index:0"></a></div>'+
      '<div style="position:absolute;right:13px;bottom:13px;z-index:999">'+
      '<a aria-label="画像を編集" style="display:block;width:38px;height:32px"></a></div>'
    frame.querySelector('a').append(second)
    const edit=frame.querySelector('[aria-label=画像を編集]')
    edit.onclick=()=>edit.textContent='Edited'
    first.after(frame,photo('third'),quote)
    const post=first.closest('article')
    post.style.marginTop='560px'
    window.scrollTo(0,500)
    window.originalTop=post.getBoundingClientRect().top
  })()`)
  await until(() => inspect('!!document.querySelector("#second .deck-enlarge")'), 'Second image is missing')
  await centered('#second .deck-enlarge', 1)
  await input('[aria-label="画像を編集"]')
  assert.equal(await inspect('document.querySelector("[aria-label=画像を編集]").textContent'), 'Edited')
  assert.ok(
    await inspect(`(() => {
    const photo=document.querySelector('#second')
    const enlarge=photo.querySelector('.deck-enlarge')
    const rect=enlarge.getBoundingClientRect()
    const box=photo.getBoundingClientRect()
    return rect.top-box.top<4 && box.right-rect.right<4 &&
      document.elementFromPoint(rect.left+rect.width/2,rect.bottom-4)===enlarge
  })()`),
    'The upper-right enlarge button is obscured by the image editor',
  )
  await input('#second .deck-enlarge')
  await current(2, 3, '#deck-media > img[alt=second]')
  await until(() => inspect(`innerWidth>${width}`), 'Gallery did not expand')
  await centered('#deck-media > button', 2)
  await hoverDuringMedia()
  assert.equal(await inspect(timeline), 'paused')
  assert.equal(await guest('notifications', timeline), 'ok')
  await inspect('document.querySelector("article").style.marginTop="650px";window.scrollTo(0,10)')
  await input('#deck-media button[aria-label="次の画像"]')
  await current(3, 3, '#deck-media > img[alt=third]')
  await input(null, 'Left')
  await current(2, 3, '#deck-media > img[alt=second]')
  assert.equal(await inspect('!!document.querySelector(\'#deck-media button[title="ダウンロード"]\')'), false)
  await close()

  const output = await app.evaluate(({ app, dialog, shell }) => {
    const dir = app.getPath('userData')
    app.setPath('pictures', dir)
    let cancel = true
    dialog.showSaveDialog = async (_, options) => {
      globalThis.framePath = options.defaultPath
      if (cancel) {
        cancel = false
        return { canceled: true }
      }
      return { canceled: false, filePath: options.defaultPath }
    }
    shell.showItemInFolder = (file) => {
      globalThis.savedFrame = file
    }
    return dir
  })
  assert.ok(
    await page.evaluate(async () => {
      const { state } = await window.deck.boot()
      return window.deck.change(state.active, { type: 'preferences', patch: { download: true } })
    }),
  )

  // X adds a real player after a poster was scanned. A second player is created on demand.
  await inspect(`(() => {
    const c = document.createElement('canvas')
    const v = window.fixtureVideo = document.createElement('video')
    v.muted = true
    v.srcObject = c.captureStream(5)
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#22cc55'
    window.drawFrame = setInterval(() => ctx.fillRect(0,0,c.width,c.height), 100)
    const player = document.createElement('div')
    player.dataset.testid='videoPlayer'
    player.append(v)
    // A player that owns its stream can release it when the video is moved.
    new MutationObserver(() => {
      if (!player.contains(v)) v.srcObject = null
    }).observe(player, {childList:true})
    const second=document.getElementById('second')
    document.getElementById('photo-frame').replaceWith(second)
    second.style.cssText=document.getElementById('first').style.cssText
    second.append(player)
    v.play()
    const tile = document.createElement('div')
    const lazy = document.createElement('div')
    tile.append(lazy)
    lazy.style.cssText = 'position:relative;width:110px;height:85px'
    lazy.dataset.testid='videoComponent'
    lazy.innerHTML='<div data-testid="tweetPhoto"><img alt="poster"></div><video></video>'
    // The inactive second player initially has no URL or Play control.
    lazy.addEventListener('pointerover', () => setTimeout(() => {
      const play = document.createElement('button')
      play.dataset.testid='playButton'
      play.onclick = () => setTimeout(() => {
        const mounted = document.createElement('div')
        mounted.dataset.testid='videoComponent'
        mounted.style.cssText=lazy.style.cssText
        const live = document.createElement('video')
        live.muted=true
        live.id='second-stream'
        mounted.append(live)
        lazy.replaceWith(mounted)
        setTimeout(()=>{live.srcObject=v.srcObject.clone()},150)
      },30)
      tile.append(play)
    },100),{once:true})
    document.getElementById('third').after(tile)
  })()`)
  await until(
    () =>
      inspect('!fixtureVideo.paused && !!document.querySelector("[data-testid=videoComponent] .deck-enlarge")'),
    'Missing video controls',
  )
  await input('#second .deck-enlarge')
  await videoFrame(2)
  // X can move the attachment above the viewport during expansion and
  // release its stream, even though the video itself fills the screen.
  assert.ok(
    await inspect(`(async () => {
      const box = document.getElementById('second')
      const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => !entry.isIntersecting)) fixtureVideo.pause()
      })
      observer.observe(box)
      window.scrollBy({top: box.getBoundingClientRect().bottom + 100, behavior: 'instant'})
      const moved = box.getBoundingClientRect().bottom < 0
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
      observer.disconnect()
      return moved
    })()`),
    'The fixture did not move the video attachment offscreen',
  )
  await until(
    () =>
      inspect(`(() => {
        const r = document.getElementById('second').getBoundingClientRect()
        return r.top < innerHeight && r.bottom > 0 && !fixtureVideo.paused
      })()`),
    'The enlarged video lost its visible timeline attachment after reflow',
  )
  const saveFrame = '#deck-media button[title="今の 1 コマを保存"]'
  await input(saveFrame)
  await until(() => app.evaluate(() => !!globalThis.framePath), 'Missing frame save dialog')
  const cancelled = await app.evaluate(() => globalThis.framePath)
  assert.equal(path.dirname(cancelled), path.join(output, 'TimelineDeck'))
  await assert.rejects(readFile(cancelled), { code: 'ENOENT' })
  assert.equal(await app.evaluate(() => globalThis.savedFrame), undefined)
  await until(
    () => inspect(`!document.querySelector('${saveFrame}').disabled`),
    'Save stayed disabled after cancel',
  )
  await input(saveFrame)
  await until(() => app.evaluate(() => !!globalThis.savedFrame), 'Video frame was not saved')
  const saved = await app.evaluate(() => globalThis.savedFrame)
  assert.equal(path.dirname(saved), path.join(output, 'TimelineDeck'))
  assert.equal(path.extname(saved), '.png')
  const png = PNG.sync.read(await readFile(saved))
  assert.deepEqual([png.width, png.height], await inspect('[fixtureVideo.videoWidth,fixtureVideo.videoHeight]'))
  const center = 4 * (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2))
  const [red, green, blue, alpha] = png.data.subarray(center, center + 4)
  assert.ok(green > 150 && red < 100 && blue < 130 && alpha === 255, 'Saved frame lost the green video content')
  console.log('Frame export respected cancellation and saved a PNG at source resolution')
  await hoverDuringMedia()
  assert.equal(await inspect(timeline), 'paused')
  assert.equal(
    await inspect('document.querySelector("article video:popover-open")===fixtureVideo && !fixtureVideo.paused'),
    true,
  )
  await centered('#deck-media > button', 2)
  await input('#deck-media button[aria-label="前のメディア"]')
  await current(1, 4, '#deck-media > img[alt=first]')
  assert.equal(
    await inspect('fixtureVideo.paused && !fixtureVideo.controls && !!fixtureVideo.closest("#second")'),
    true,
  )
  await input(null, 'Right')
  await current(2, 4, 'article video[controls]:popover-open')
  await inspect('fixtureVideo.play();true')
  await until(() => inspect('!fixtureVideo.paused'), 'Video did not resume')
  await input(null, 'Right')
  await current(3, 4, '#deck-media > img[alt=third]')
  await input(null, 'Right')
  await videoFrame(4)
  assert.ok(
    await inspect('document.querySelector("video:popover-open").id==="second-stream" && fixtureVideo.paused'),
  )
  await input(null, 'Left')
  await current(3, 4, '#deck-media > img[alt=third]')
  await input(null, 'Right')
  await videoFrame(4)
  assert.ok(await inspect('document.querySelector("#second-stream").matches(":popover-open")'))
  await inspect('window.scrollTo(0,0)')
  await close()
  assert.equal(await inspect('document.querySelectorAll("article video").length'), 2)
  // Two adjacent video attachments. Replacing the second wrapper after
  // opening the first must not leave a stale reference in the gallery.
  await inspect(`(async () => {
    // Finish the previous gallery's deferred scroll restore before moving the timeline.
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    document.querySelector("#third").remove()
    window.scrollTo({top:500, behavior:'instant'})
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    window.originalTop=document.querySelector("article").getBoundingClientRect().top
  })()`)
  await input('#second .deck-enlarge')
  await videoFrame(2, 3)
  await inspect(`(async()=>{
    const previous=document.getElementById('second-stream')
    const wrapper=previous.parentElement
    const next=wrapper.cloneNode(false)
    const clip = await new Promise(resolve=>{
      const recorder=new MediaRecorder(previous.srcObject,{mimeType:'video/webm'})
      recorder.ondataavailable=(event)=>resolve(event.data)
      recorder.start()
      setTimeout(()=>recorder.stop(),1000)
    })
    const video=document.createElement('video')
    video.id='new-stream'
    video.muted=true
    video.loop=true
    video.src=window.secondUrl=URL.createObjectURL(clip)
    next.append(video)
    wrapper.replaceWith(next)
  })()`)
  await input('#deck-media button[aria-label="次のメディア"]')
  await videoFrame(3, 3)
  assert.ok(
    await inspect('document.querySelector("video:popover-open").currentSrc===secondUrl && fixtureVideo.paused'),
  )
  await input(null, 'Left')
  await videoFrame(2, 3)
  await close()
  // A quoted poster has no timestamp link. Its own player arrives beside
  // the poster in a new quote node, while the outer post has two videos.
  // Let the previous gallery's deferred restore finish before positioning
  // the next poster. A layout that is correct for one frame is not settled.
  await inspect(`(async () => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    const quote = document.querySelector('[data-testid=quoteTweet]')
    const poster = document.querySelector('#quoted img')
    poster.src = 'https://pbs.twimg.com/ext_tw_video_thumb/9900/preview.jpg'
    await poster.decode()
    window.dispatchEvent(new WheelEvent('wheel', {deltaY: 100}))
    // The quote's position depends on line wrapping, text size and viewport height.
    poster.closest('#quoted').scrollIntoView({block:'center',behavior:'instant'})
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    window.originalTop = document.querySelector('article').getBoundingClientRect().top
    // Native hover may precede a click as the viewport moves. Require the
    // gallery to activate this specific quote before mounting its own player.
    quote.addEventListener('pointerover', function mount() {
      if (!document.querySelector('#deck-media')) return
      quote.removeEventListener('pointerover', mount)
      setTimeout(() => {
        const next = quote.cloneNode(true)
        next.querySelector('.deck-enlarge')?.remove()
        const v = document.createElement('video')
        v.id = 'quoted-stream'
        v.muted = true
        v.srcObject = fixtureVideo.srcObject.clone()
        next.append(v)
        quote.replaceWith(next)
      }, 150)
    })
  })()`)
  const openQuote = async () => {
    await until(
      () =>
        inspect(`(() => {
        const button = document.querySelector('#quoted .deck-enlarge')
        if (!button) return false
        const r = button.getBoundingClientRect()
        return document.elementFromPoint(r.x + r.width/2, r.y + r.height/2) === button
      })()`),
      'The quoted poster control was outside the viewport or covered',
    )
    await input('#quoted .deck-enlarge')
  }
  await openQuote()
  await until(() => inspect('!!document.querySelector("#deck-media")'), 'Quote click missed the gallery')
  await until(
    () =>
      inspect(
        '!!document.querySelector("#quoted-stream[controls]:popover-open") && !document.querySelector("#quoted-stream").paused',
      ),
    'The quote lost its own video during reflow',
  )
  assert.ok(await inspect('!document.querySelector("#deck-media output") && !fixtureVideo.controls'))
  await close()

  // X can require opening the quoted post to mount its player. This is
  // an in-page navigation. TweetDetail must load without resuming Home.
  await inspect(`(() => {
    const quote = document.querySelector('[data-testid=quoteTweet]')
    quote.setAttribute('role','link')
    document.querySelector('#quoted-stream').remove()
    const original = document.querySelector('article')
    quote.onclick = async () => {
      history.pushState({}, '', '/source/status/999')
      const detail = document.createElement('article')
      original.replaceWith(detail)
      window.addEventListener('popstate', () => detail.replaceWith(original), {once:true})
      const result = await fetch('/i/api/graphql/fixture/TweetDetail').then(r=>r.text())
      if(result !== 'ok') return
      detail.innerHTML = '<a href="/source/status/999"><time>Original</time></a><div data-testid="videoPlayer"><video id="original-player"></video></div>'
      const video = detail.querySelector('video')
      video.muted = true
      video.srcObject = fixtureVideo.srcObject.clone()
    }
  })()`)
  await openQuote()
  const source = 'source/status/999'
  await until(
    () =>
      guest(
        source,
        '!!document.querySelector("#original-player[controls]:popover-open") && !document.querySelector("#original-player").paused && document.querySelector("#original-player").readyState>=2',
      ),
    'The quoted post detail did not open its player',
  )
  assert.equal(await guest(source, timeline), 'paused')
  await input('#deck-media button[aria-label="閉じる"]', undefined, source)
  await until(
    () =>
      inspect(
        `innerWidth===${width} && !document.querySelector("#deck-media") && Math.abs(document.querySelector("article").getBoundingClientRect().top-window.originalTop)<1`,
      ),
    'Leaving the quote player did not return to the original timeline position',
  )
  assert.equal(await inspect(timeline), 'ok')
  console.log('Recreated inline and post-detail quote players stayed separate from the outer post')
  await inspect(
    'URL.revokeObjectURL(secondUrl); clearInterval(drawFrame); fixtureVideo.srcObject.getTracks().forEach(track=>track.stop()); document.querySelector("article").style.marginTop="";window.scrollTo(0,0)',
  )
  // Move the native pointer off the Close button. A synthetic DOM event
  // alone lets Chromium replay a hover when the column widens again.
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
    wc.sendInputEvent({ type: 'mouseLeave', x: -1, y: -1 })
  })
  console.log('Media paused only its own timeline and restored the post after reflow')
  console.log('Enlarged video frames, delayed playback, mixed media navigation and player restore passed')
}
