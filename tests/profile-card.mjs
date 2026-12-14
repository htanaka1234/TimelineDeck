import assert from 'node:assert/strict'
import { defaults, id, initialState, makeColumn, register } from '../src/model.ts'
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
      const profile = path === '/ao'
      if (profile) globalThis.previews.push(path)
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
    assert.equal(await guest('scrollY'), 0)
    console.log(
      '262px column fitted X and fallback cards, reused one profile lookup, and preserved scroll position',
    )
  } finally {
    await app.evaluate((_, bounds) => globalThis.testDeck.setBounds(bounds), original)
  }
}
