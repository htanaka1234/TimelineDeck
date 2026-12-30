import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { until } from './windows.mjs'

export async function testProfileCard(app, page) {
  const profile = { id: id(), handle: 'reader', name: 'Reader', badge: 'R', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.prefs.preferredBrowser = 'web'
  const column = makeColumn(profile, 'lists', { ...defaults, refreshSeconds: 0 }, 'https://x.com/i/lists/9988')
  state.decks[0].columns = [column]
  const original = await app.evaluate(({ session }, id) => {
    const ses = session.fromPartition('persist:deck-' + id)
    globalThis.previews = []
    globalThis.studioRequests = 0
    ses.protocol.handle('https', (req) => {
      const path = new URL(req.url).pathname
      if (path === '/profile_images/789/umi.jpg')
        return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"/>', {
          headers: { 'content-type': 'image/svg+xml' },
        })
      if (path.endsWith('/CreatorStudioTabBarItemQuery')) {
        globalThis.studioRequests++
        return new Response('', { status: 429 })
      }
      if (path.endsWith('/UserByScreenName'))
        return new Response('Following', { headers: { 'x-rate-limit-remaining': '0' } })
      const profile = ['/ao', '/sora', '/umi', '/nagi', '/riku'].includes(path)
      if (profile) globalThis.previews.push(path)
      if (path === '/nagi') {
        const first = globalThis.previews.filter((p) => p === path).length === 1
        return new Response(
          first
            ? '<main></main>'
            : '<main><script>fetch("/i/api/graphql/fixture/UserByScreenName").then(() => document.querySelector("main").innerHTML = \'<button data-testid="567-unfollow" aria-label="Following @Nagi">Following</button>\')</script></main>',
          { headers: { 'content-type': 'text/html' } },
        )
      }
      const other =
        '<button data-testid="456-follow" aria-label="Follow @Ao2" onclick="localStorage.actions+=\'other\'">Follow</button>'
      if (path === '/umi')
        return new Response(
          '<meta charset="utf-8"><main>' +
            other +
            '<script>fetch("/i/api/graphql/fixture/CreatorStudioTabBarItemQuery").catch(()=>{})</script>' +
            '<div data-testid="UserName"><div>海の写真</div><div>@Umi</div></div>' +
            '<div data-testid="UserAvatar-Container-Umi"><img src="https://pbs.twimg.com/profile_images/789/umi.jpg"></div>' +
            '<button data-testid="789-unfollow" aria-label="Following @Umi">Following</button>' +
            '<div data-testid="UserDescription">Ocean views</div><a href="/umi/following">42 following</a></main>',
          { headers: { 'content-type': 'text/html' } },
        )
      if (path === '/sora')
        return new Response(
          '<main>' +
            other +
            (globalThis.previews.filter((p) => p === path).length > 1
              ? '<button data-testid="987-follow" aria-label="Follow @Sora">Follow</button>'
              : '') +
            '<script>fetch("/i/api/graphql/fixture/CreatorStudioTabBarItemQuery")</script>' +
            '<div data-testid="UserDescription">Mountain trails</div><a href="/sora/following">84 following</a><a href="/sora/followers">16 followers</a></main>',
          { headers: { 'content-type': 'text/html' } },
        )
      return new Response(
        '<!doctype html><meta charset="utf-8"><main data-testid="primaryColumn">' +
          (profile
            ? other +
              `<button id="ao" data-testid="123-follow" aria-label="Follow @Ao">Follow</button>
              <script>
                const button = document.getElementById('ao')
                localStorage.actions ??= ''
                if (localStorage.hold) {
                  const main = document.querySelector('main')
                  main.remove()
                  window.onstorage = () => {
                    if (!localStorage.hold) document.body.append(main)
                  }
                }
                if (localStorage.following) {
                  button.dataset.testid = '123-unfollow'
                  button.ariaLabel = button.textContent = 'Following @Ao'
                }
                button.onclick = () => {
                  if (button.dataset.testid === '123-follow') {
                    localStorage.actions += 'follow '
                    button.dataset.testid = '123-unfollow'
                    button.ariaLabel = button.textContent = 'Following @Ao'
                    return
                  }
                  localStorage.actions += 'unfollow '
                  const dialog = document.createElement('div')
                  dialog.role = 'alertdialog'
                  dialog.innerHTML = 'Unfollow @Ao? <button data-testid="confirmationSheetConfirm">Unfollow</button>'
                  dialog.querySelector('button').onclick = () => {
                    localStorage.actions += 'confirm '
                    dialog.remove()
                    button.dataset.testid = '123-follow'
                    button.ariaLabel = button.textContent = 'Follow @Ao'
                  }
                  document.body.append(dialog)
                }
              </script><div data-testid="UserDescription">鉄道と旅の写真を撮っています。</div><a href="/Ao/following">23 フォロー中</a><a href="/Ao/verified_followers">123 フォロワー</a>`
            : '<style>body{margin:0;font:14px/32px system-ui;color:#17202a;background:white}article{padding:64px 12px;height:1200px}a{color:inherit;text-decoration:none}</style><article data-testid="tweet"><div data-testid="User-Name"><a href="/Ao"><b>青空写真館</b></a> <a href="/Ao">@Ao</a></div><div data-testid="tweetText">今日は海沿いの街に来ました。</div></article>') +
          '</main>',
        { headers: { 'content-type': 'text/html' } },
      )
    })
    return globalThis.testDeck.getBounds()
  }, profile.id)
  try {
    assert.ok(await page.evaluate((s) => window.deck.capabilities.test.seed(s), state))
    await page.reload()
    await page.waitForSelector('#web-' + column.id)
    await app.evaluate(() => globalThis.testDeck.setContentSize(274, 640))
    const guest = (script, xy, click = false) =>
      app.evaluate(
        ({ webContents }, [url, script, xy, click]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          if (!wc || wc.isLoading()) return
          if (xy) wc.sendInputEvent({ type: 'mouseMove', x: xy[0], y: xy[1] })
          if (click) {
            for (const type of ['mouseDown', 'mouseUp'])
              wc.sendInputEvent({ type, x: xy[0], y: xy[1], button: 'left', clickCount: 1 })
          }
          return wc.executeJavaScript(script)
        },
        [column.url, script, xy, click],
      )
    const leaveCard = async () => {
      const outside = [2, 400]
      assert.ok(await guest(`!document.elementFromPoint(${outside.join(',')}).closest('.deck-profile')`))
      await guest('true', outside)
      await until(() => guest("!document.querySelector('.deck-profile')"), 'Preview remained after leaving')
    }
    await until(
      () => guest("innerWidth===262 && !!document.querySelector('.deck-head-up')"),
      'Missing minimum-width column',
    )
    // The viewport width can change before the resize event that dismisses hover cards.
    await guest('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
    await guest("localStorage.hold = 'yes'", [30, 80])
    await until(
      () => guest("!!document.querySelector('.deck-profile [role=progressbar]')"),
      'Missing loading state',
    )
    await guest("localStorage.removeItem('hold')")
    await until(
      () => guest("document.querySelector('.deck-profile')?.innerText.includes('123 フォロワー')"),
      'Missing profile preview',
    )
    const [text, x, right] = await guest(
      "(()=>{const c=document.querySelector('.deck-profile'),r=c.getBoundingClientRect();return [c.innerText,r.x,r.right]})()",
    )
    assert.match(text, /青空写真館[\s\S]*@Ao[\s\S]*鉄道と旅/)
    assert.ok(x > 0 && right < 262)
    assert.deepEqual(
      await guest(`(() => {
        const bio = document.querySelector('.deck-profile .deck-bio')
        const counts = bio.querySelector('strong')
        return [counts.innerText, getComputedStyle(counts).fontWeight, getComputedStyle(bio).fontWeight]
      })()`),
      ['23 フォロー中 · 123 フォロワー', '700', '400'],
    )
    if (process.platform === 'win32') {
      const { default: koffi } = await import('koffi')
      const post = koffi.load('user32.dll').func('bool PostMessageW(uint64_t, uint32_t, uint64_t, int64_t)')
      const point = await guest(`(() => {
        const handle = document.querySelector('.deck-profile a span')
        const r = handle.getBoundingClientRect()
        return { x: Math.round(r.left + 4), y: Math.round(r.top + r.height / 2) }
      })()`)
      await until(
        () =>
          guest(
            `document.elementFromPoint(${point.x}, ${point.y})?.closest('.deck-profile a')?.textContent.includes('@Ao')`,
          ),
        'Profile link did not receive pointer input',
      )
      const hwnd = await app.evaluate(
        ({ Menu, shell, webContents }, [url, point]) => {
          const popup = Menu.prototype.popup
          const open = shell.openExternal
          shell.openExternal = async (url) => {
            globalThis.profileUrl = url
            shell.openExternal = open
          }
          Menu.prototype.popup = function (options) {
            Menu.prototype.popup = popup
            this.once('menu-will-show', () => {
              globalThis.profileMenuShown = true
            })
            popup.call(this, { ...options, x: 110, y: 200 })
          }
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
            wc.sendInputEvent({ type, ...point, button: 'right', clickCount: 1 })
          return String(globalThis.testDeck.getNativeWindowHandle().readBigUInt64LE())
        },
        [column.url, point],
      )
      await until(() => app.evaluate(() => globalThis.profileMenuShown), 'Missing profile menu')
      // Only native selection asks Electron for the focused WebContents. Home, Down, Right, Home, Enter.
      for (const key of [36, 40, 39, 36, 13]) {
        assert.ok(post(BigInt(hwnd), 0x100, key, 1))
        assert.ok(post(BigInt(hwnd), 0x101, key, 0xc0000001))
      }
      await until(() => app.evaluate(() => globalThis.profileUrl), 'Profile link did not open')
      assert.equal(await app.evaluate(() => globalThis.profileUrl), 'https://x.com/Ao')
      console.log('Native profile menu opened https://x.com/Ao')
    }
    await leaveCard()
    await guest('true', [92, 80])
    await until(
      () => guest("document.querySelector('.deck-profile')?.innerText.includes('123 フォロワー')"),
      'Missing cached profile',
    )
    await guest(
      `document.body.insertAdjacentHTML('beforeend','<div data-testid="HoverCard" style="position:fixed;top:100px;left:80px;width:300px"><a href="/Ao/followers"><span style="font-weight:400">123 Followers</span></a></div>')`,
    )
    await until(
      () =>
        guest(
          "!document.querySelector('.deck-profile') && document.querySelector('[data-testid=HoverCard]').getBoundingClientRect().right<=262",
        ),
      'X card duplicated or clipped',
    )
    assert.equal(
      await guest("getComputedStyle(document.querySelector('[data-testid=HoverCard] span')).fontWeight"),
      '700',
    )
    assert.deepEqual(await app.evaluate(() => globalThis.previews), ['/ao'])
    await guest('true', [14, 400])
    await guest(`document.querySelector('[data-testid=HoverCard]').remove()
      document.querySelector('article').insertAdjacentHTML('beforeend',
        '<div role="link"><div data-testid="User-Name"><b id="quoted">空の旅</b> <span dir="ltr">@Sora</span><time>12h</time></div>' +
        '<div data-testid="tweetText">Hello @Ao</div></div>' +
        '<div data-testid="quoteTweet"><div data-testid="UserAvatar-Container-Sora" id="avatar">Avatar</div>' +
        '<div data-testid="User-Name">空の旅</div></div>' +
        '<a href="/Sora/status/876"><div data-testid="quoteTweetContainer"><div data-testid="User-Name" id="status-author">空の旅</div></div></a>')`)
    const hover = async (selector, click = false) => {
      await until(() => guest(`!!document.querySelector('${selector}')`), 'Missing ' + selector)
      const point = await guest(
        `(()=>{const b=document.querySelector('${selector}').getBoundingClientRect(); return [Math.round(b.left+Math.min(20,b.width/2)),Math.round(b.top+b.height/2)]})()`,
      )
      await guest('true', point, click)
    }
    for (const selector of ['#quoted', '#avatar', '#status-author']) {
      await hover(selector)
      await until(
        () => guest("document.querySelector('.deck-profile')?.innerText.includes('Mountain trails')"),
        'Missing quoted author at ' + selector,
      )
      assert.equal(await guest("document.querySelector('.deck-profile a[href]').pathname"), '/Sora')
      assert.equal(
        await guest("!!document.querySelector('.deck-profile button[data-action=follow]')"),
        selector !== '#quoted',
      )
      assert.match(await guest("document.querySelector('.deck-profile a').innerText"), /^空の旅[\s\S]*@Sora/)
      await leaveCard()
    }
    await hover('[role=link] [data-testid=tweetText]')
    await guest('new Promise(resolve=>setTimeout(resolve,800))')
    assert.equal(await guest("!!document.querySelector('.deck-profile')"), false)
    assert.deepEqual(await app.evaluate(() => globalThis.previews), ['/ao', '/sora', '/sora'])
    await guest('true', [30, 80])
    const action = (name) => `.deck-profile button[data-action=${name}]:enabled`
    const expectButton = (name, label) =>
      until(
        () => guest(`document.querySelector('${action(name)}')?.innerText.trim() === '${label}'`),
        'Missing ' + label,
      )
    await expectButton('follow', 'フォロー')
    assert.deepEqual(await app.evaluate(() => globalThis.previews), ['/ao', '/sora', '/sora'])
    const capture = async (file) => {
      await guest('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
      const [dir, image] = await app.evaluate(async ({ app, webContents }, url) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
        return [app.getPath('userData'), (await wc.capturePage()).toPNG().toString('base64')]
      }, column.url)
      await writeFile(path.join(dir, file), image, 'base64')
    }
    await capture('profile-card.png')

    await leaveCard()
    await guest(`document.querySelector('article').insertAdjacentHTML('beforeend',
        '<div role="link"><div data-testid="User-Name"><a id="umi" href="/Umi">@Umi</a></div></div>')`)
    await hover('#umi')
    await until(
      () =>
        guest(
          "document.querySelector('.deck-profile')?.innerText.includes('@Umi') && !document.querySelector('.deck-profile [role=progressbar]')",
        ),
      'No profile result for @Umi',
      16000,
    )
    assert.ok(
      await app.evaluate(() => globalThis.previews.includes('/umi')),
      'Creator Studio limit blocked profile',
    )
    assert.equal(await guest("document.querySelector('.deck-profile button')?.innerText"), 'フォロー中')
    assert.match(await guest("document.querySelector('.deck-profile').innerText"), /Ocean views/)
    assert.equal(await app.evaluate(() => globalThis.studioRequests), 1)
    await leaveCard()
    await guest(`document.querySelector('[role=link] [data-testid=tweetText]').innerHTML =
      '<a id="mention" href="/umi?ref_src=twsrc"><span>@</span>Umi</a> ' +
      '<a id="mismatch" href="/Ao">@Umi</a> <a id="external" href="https://example.org/Umi">@Umi</a>'
      document.querySelector('#mention').addEventListener('click', e => {
        window.clickedMention = !e.defaultPrevented && e.currentTarget.pathname
        e.preventDefault()
      })`)
    await hover('#mention span')
    await expectButton('unfollow', 'フォロー中')
    assert.equal(await guest("document.querySelector('.deck-profile a').pathname.toLowerCase()"), '/umi')
    assert.match(
      await guest("document.querySelector('.deck-profile a').innerText"),
      /^海の写真[\s\S]*@Umi[\s\S]*Ocean views/,
    )
    await until(
      () => guest("document.querySelector('.deck-profile img')?.naturalWidth === 48"),
      'Missing mention avatar',
    )
    await hover('#mention', true)
    await until(() => guest("window.clickedMention === '/umi'"), 'Mention click was intercepted')
    await leaveCard()
    for (const selector of ['#mismatch', '#external']) {
      await hover(selector)
      await guest('new Promise(resolve=>setTimeout(resolve,800))')
      assert.equal(await guest("!!document.querySelector('.deck-profile')"), false, selector)
    }
    await guest(`document.querySelector('article').insertAdjacentHTML('beforeend',
      '返信先 <a id="reply" href="/Ao">@Ao</a>')`)
    await hover('#reply')
    await expectButton('follow', 'フォロー')
    await hover(action('follow'), true)
    await until(() => guest("localStorage.actions === 'follow '"), 'Follow did not reach @Ao')
    await hover('.deck-profile a[href]')
    await expectButton('unfollow', 'フォロー中')
    await hover(action('unfollow'))
    await expectButton('unfollow', 'フォロー解除')
    await hover(action('unfollow'), true)
    await expectButton('cancel', 'キャンセル')
    await capture('profile-confirm.png')
    await hover(action('cancel'), true)
    await hover('.deck-profile a[href]')
    await expectButton('unfollow', 'フォロー中')
    assert.equal(await guest('localStorage.actions'), 'follow ')
    await hover(action('unfollow'), true)
    await hover(action('confirm'), true)
    await expectButton('follow', 'フォロー')
    assert.equal(await guest('localStorage.actions'), 'follow unfollow confirm ')

    await leaveCard()
    await guest('true', [30, 80])
    await expectButton('follow', 'フォロー')
    await leaveCard()
    await guest("localStorage.following = 'yes'")
    await guest('true', [30, 80])
    await expectButton('follow', 'フォロー')
    await hover(action('follow'), true)
    await until(() => guest(`!!document.querySelector('${action('unfollow')}')`), 'Stale follow state')
    assert.equal(await guest('localStorage.actions'), 'follow unfollow confirm ')

    await leaveCard()
    await guest('true', [30, 80])
    await expectButton('unfollow', 'フォロー中')
    await leaveCard()
    await guest("localStorage.hold = 'yes'", [30, 80])
    await expectButton('unfollow', 'フォロー中')
    await hover(action('unfollow'), true)
    await hover(action('confirm'), true)
    await leaveCard()
    await guest("localStorage.removeItem('hold')")
    await until(
      () => guest("localStorage.actions === 'follow unfollow confirm unfollow confirm '"),
      'Lost confirmed action on leave',
    )
    assert.equal(await guest('location.href'), column.url)
    assert.equal(await guest('scrollY'), 0)
    await guest(`document.querySelector('article').insertAdjacentHTML('beforeend',
      '<div data-testid="User-Name"><a id="nagi" href="/Nagi">@Nagi</a> <a id="riku" href="/Riku">@Riku</a></div>')`)
    await hover('#nagi')
    await until(
      () => guest("document.querySelector('.deck-profile button')?.innerText === 'フォロー中'"),
      'No recovery after a stalled profile',
      19000,
    )
    assert.equal(await app.evaluate(() => globalThis.previews.filter((p) => p === '/nagi').length), 2)
    await leaveCard()
    await hover('#riku')
    await until(
      () =>
        guest("document.querySelector('.deck-profile')?.innerText.includes('フォロー状態を確認できませんでした')"),
      'Missing profile rate-limit feedback',
      4000,
    )
    assert.equal(await app.evaluate(() => globalThis.previews.includes('/riku')), false)
    console.log(
      '262px tile fitted native and cached cards, isolated quoted authors and followed and unfollowed @Ao',
    )
  } finally {
    await app.evaluate((_, bounds) => globalThis.testDeck.setBounds(bounds), original)
  }
}
