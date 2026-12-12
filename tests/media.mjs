import assert from 'node:assert/strict'

export async function testMedia(app, guest, until) {
  const inspect = (code) => guest('home', code)
  const timeline = 'fetch("/i/api/graphql/demo/HomeLatestTimeline").then(r=>r.text()).catch(()=>"paused")'
  const width = await inspect('innerWidth')
  async function input(selector, key) {
    await app.evaluate(
      async ({ webContents }, [selector, key]) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === 'https://x.com/home')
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
      [selector, key],
    )
  }
  const current = async (number, total, selector) =>
    until(
      () =>
        inspect(`document.querySelector('#deck-media output')?.textContent === '${number} / ${total}' &&
       !!document.querySelector('#deck-media > ${selector}')`),
      'Gallery did not display ' + number + '/' + total + ' ' + selector,
    )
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
    first.after(photo('second'),photo('third'),quote)
    const post=first.closest('article')
    post.style.marginTop='560px'
    window.scrollTo(0,500)
    window.originalTop=post.getBoundingClientRect().top
  })()`)
  await until(() => inspect('!!document.querySelector("#second .deck-enlarge")'), 'Second image is missing')
  await input('#second .deck-enlarge')
  await current(2, 3, 'img[alt=second]')
  await until(() => inspect(`innerWidth>${width}`), 'Gallery did not expand')
  assert.equal(await inspect(timeline), 'paused')
  assert.equal(await guest('notifications', timeline), 'ok')
  await inspect('document.querySelector("article").style.marginTop="650px";window.scrollTo(0,10)')
  await input('#deck-media button[aria-label="次の画像"]')
  await current(3, 3, 'img[alt=third]')
  await input(null, 'Left')
  await current(2, 3, 'img[alt=second]')
  await close()

  // X adds a real player after a poster was scanned. A second player is created on demand.
  await inspect(`(() => {
    const c = document.createElement('canvas')
    const v = window.fixtureVideo = document.createElement('video')
    v.muted = true
    v.srcObject = c.captureStream(5)
    c.getContext('2d').fillRect(0,0,100,100)
    const player = document.createElement('div')
    player.dataset.testid='videoPlayer'
    player.append(v)
    document.getElementById('second').append(player)
    v.play()
    const lazy = document.createElement('div')
    lazy.style.cssText = 'position:relative;width:110px;height:85px'
    lazy.dataset.testid='videoComponent'
    lazy.innerHTML='<div data-testid="tweetPhoto"><img alt="poster"></div><button data-testid="playButton">Play</button>'
    lazy.querySelector('button').onclick = () => setTimeout(() => {
      const live = document.createElement('video')
      live.muted=true
      live.srcObject=v.srcObject
      lazy.append(live)
    },30)
    document.getElementById('third').after(lazy)
  })()`)
  await until(
    () =>
      inspect('!fixtureVideo.paused && !!document.querySelector("[data-testid=videoComponent] .deck-enlarge")'),
    'Missing video controls',
  )
  await input('#second .deck-enlarge')
  await current(2, 4, 'video[controls]')
  assert.equal(await inspect(timeline), 'paused')
  assert.equal(
    await inspect('document.querySelector("#deck-media video")===fixtureVideo && !fixtureVideo.paused'),
    true,
  )
  await input('#deck-media button[aria-label="前のメディア"]')
  await current(1, 4, 'img[alt=first]')
  assert.equal(
    await inspect('fixtureVideo.paused && !fixtureVideo.controls && !!fixtureVideo.closest("#second")'),
    true,
  )
  await input(null, 'Right')
  await current(2, 4, 'video[controls]')
  await inspect('fixtureVideo.play();true')
  await until(() => inspect('!fixtureVideo.paused'), 'Video did not resume')
  await input(null, 'Right')
  await current(3, 4, 'img[alt=third]')
  await input(null, 'Right')
  await current(4, 4, 'video[controls]')
  await inspect('window.scrollTo(0,0)')
  await close()
  assert.equal(await inspect('document.querySelectorAll("article video").length'), 2)
  await inspect(
    'fixtureVideo.srcObject.getTracks().forEach(track=>track.stop()); document.querySelector("article").style.marginTop="";window.scrollTo(0,0); document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))',
  )
  console.log('Media paused only its own timeline and restored the post after reflow')
  console.log('Photo gallery, quote isolation, late player, mixed media navigation and player restore passed')
}
