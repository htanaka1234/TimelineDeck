import assert from 'node:assert/strict'
import { defaults, id, initialState, makeColumn, register } from '@timelinedeck/core/model'
import { until } from './windows.mjs'

export async function testProfileCard(app, page) {
  const profile = { id: id(), handle: 'reader', name: 'Reader', badge: 'R', color: '#3388cc' }
  const state = register(initialState(), profile)
  const column = makeColumn(profile, 'lists', { ...defaults, refreshSeconds: 0 }, 'https://x.com/i/lists/9988')
  state.decks[0].columns = [column]
  const original = await app.evaluate(({ session }, id) => {
    const ses = session.fromPartition('persist:deck-' + id)
    globalThis.previews = []
    ses.protocol.handle('https', (req) => {
      const path = new URL(req.url).pathname
      const profile = path === '/ao' || path === '/sora'
      if (profile) globalThis.previews.push(path)
      if (path === '/sora')
        return new Response(
          '<main><div data-testid="UserDescription">Mountain trails</div><a href="/sora/following">84 following</a><a href="/sora/followers">16 followers</a></main>',
          { headers: { 'content-type': 'text/html' } },
        )
      return new Response(
        '<!doctype html><meta charset="utf-8"><main data-testid="primaryColumn">' +
          (profile
            ? '<div data-testid="UserDescription">鉄道と旅の写真を撮っています。</div><a href="/Ao/following">23 フォロー中</a><a href="/Ao/verified_followers">123 フォロワー</a>'
            : '<style>body{margin:0;font:14px/32px system-ui;color:#17202a}article{padding:64px 12px;height:1200px}a{color:inherit;text-decoration:none}</style><article data-testid="tweet"><div data-testid="User-Name"><a href="/Ao"><b>青空写真館</b></a> <a href="/Ao">@Ao</a></div><div data-testid="tweetText">今日は海沿いの街に来ました。</div></article>') +
          '</main>',
        { headers: { 'content-type': 'text/html' } },
      )
    })
    return globalThis.testDeck.getBounds()
  }, profile.id)
  try {
    assert.ok(await page.evaluate((s) => window.deck.seed(s), state))
    await page.reload()
    await page.waitForSelector('#web-' + column.id)
    await app.evaluate(() => globalThis.testDeck.setContentSize(274, 640))
    const guest = (script, xy) =>
      app.evaluate(
        ({ webContents }, [url, script, xy]) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
          if (!wc || wc.isLoading()) return
          if (xy) wc.sendInputEvent({ type: 'mouseMove', x: xy[0], y: xy[1] })
          return wc.executeJavaScript(script)
        },
        [column.url, script, xy],
      )
    await until(
      () => guest("innerWidth===262 && !!document.querySelector('.deck-head-up')"),
      'Missing minimum-width column',
    )
    // The viewport width can change before the resize event that dismisses hover cards.
    await guest('new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))')
    await guest('true', [30, 80])
    await until(
      () => guest("document.querySelector('.deck-profile')?.innerText.includes('123 フォロワー')"),
      'Missing profile preview',
    )
    const [text, x, right] = await guest(
      "(()=>{const c=document.querySelector('.deck-profile'),r=c.getBoundingClientRect();return [c.innerText,r.x,r.right]})()",
    )
    assert.match(text, /青空写真館[\s\S]*@Ao[\s\S]*鉄道と旅/)
    assert.ok(x > 0 && right < 262)
    await guest('true', [14, 400])
    await until(() => guest("!document.querySelector('.deck-profile')"), 'Preview remained after leaving')
    await guest('true', [92, 80])
    await until(
      () => guest("document.querySelector('.deck-profile')?.innerText.includes('123 フォロワー')"),
      'Missing cached profile',
    )
    await guest(
      `document.body.insertAdjacentHTML('beforeend','<div data-testid="HoverCard" style="position:fixed;top:100px;left:80px;width:300px">Native</div>')`,
    )
    await until(
      () =>
        guest(
          "!document.querySelector('.deck-profile') && document.querySelector('[data-testid=HoverCard]').getBoundingClientRect().right<=262",
        ),
      'X card duplicated or clipped',
    )
    assert.deepEqual(await app.evaluate(() => globalThis.previews), ['/ao'])
    await guest('true', [14, 400])
    await guest(`document.querySelector('[data-testid=HoverCard]').remove()
      document.querySelector('article').insertAdjacentHTML('beforeend',
        '<div role="link"><div data-testid="User-Name"><b id="quoted">空の旅</b> <span dir="ltr">@Sora</span> <time>12h</time></div>' +
        '<div data-testid="tweetText">Hello @Ao</div></div>' +
        '<div data-testid="quoteTweet"><div data-testid="UserAvatar-Container-Sora" id="avatar">Avatar</div>' +
        '<div data-testid="User-Name">空の旅</div></div>' +
        '<a href="/Sora/status/876"><div data-testid="quoteTweetContainer"><div data-testid="User-Name" id="status-author">空の旅</div></div></a>')`)
    const hover = async (selector) => {
      const point = await guest(
        `(()=>{const b=document.querySelector('${selector}').getBoundingClientRect(); return [Math.round(b.left+5),Math.round(b.top+b.height/2)]})()`,
      )
      await guest('true', point)
    }
    for (const selector of ['#quoted', '#avatar', '#status-author']) {
      await hover(selector)
      await until(
        () => guest("document.querySelector('.deck-profile')?.innerText.includes('Mountain trails')"),
        'Missing quoted author at ' + selector,
      )
      assert.equal(await guest("document.querySelector('.deck-profile').pathname"), '/Sora')
      assert.match(await guest("document.querySelector('.deck-profile').innerText"), /^空の旅[\s\S]*@Sora/)
      await guest('true', [14, 400])
      await until(() => guest("!document.querySelector('.deck-profile')"), 'Quote preview stayed open')
    }
    await hover('[role=link] [data-testid=tweetText]')
    await guest('new Promise(resolve=>setTimeout(resolve,800))')
    assert.equal(await guest("!!document.querySelector('.deck-profile')"), false)
    assert.deepEqual(await app.evaluate(() => globalThis.previews), ['/ao', '/sora'])
    assert.equal(await guest('scrollY'), 0)
    console.log(
      '262px tile fitted native and fallback cards and reused separate lookups for original and quoted authors',
    )
  } finally {
    await app.evaluate((_, bounds) => globalThis.testDeck.setBounds(bounds), original)
  }
}
