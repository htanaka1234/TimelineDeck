import { createServer } from 'node:http'
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { _electron } from 'playwright-core'
import { post } from '../posts.mjs'
import { browserSwitches, writeProfile } from '../apps.mjs'
import { buildState, presets } from '../scenarios.mjs'
import { startServer } from '../server.mjs'
import { readSnapshot } from '../snapshot.mjs'
import { Backend, tweetResult, viewer } from '../responses.mjs'
import { until } from '../devtools.mjs'
import { setTimeout as wait } from 'node:timers/promises'

const retry = process.argv.includes('--retry')
const deep = process.argv.includes('--deep')
const switching = process.argv.includes('--switch')
const legacy = process.argv.includes('--legacy')
const dir = await mkdtemp(process.cwd() + '/.test-spa/interactions-')
const state = buildState({ ...presets.light, notifications: 0 }, 0)
Object.assign(state.prefs, { sharedSpa: !legacy, mediaViewer: true, download: true })
Object.assign(state.decks[0].columns[0], {
  width: 620,
  composer: !switching,
  sidebar: !switching,
  homeTab: switching ? 'forYou' : 'following',
})
await writeProfile('electron', dir, state, [{ x: 0, y: 0, width: 1540, height: 840 }])
const quoted = { ...post('list/1000', 0, Date.now() - 500000), text: 'Quoted clip', media: [] }
const backend = new Backend()
const clip = tweetResult({
  ...quoted,
  media: [{ key: 'clip', width: 320, height: 180, id: '123456789123456789' }],
})
const media = clip.legacy.extended_entities.media[0]
Object.assign(media, {
  type: 'video',
  media_key: '7_' + media.id_str,
  media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/clip.320x180.png',
  video_info: {
    duration_millis: 2000,
    aspect_ratio: [16, 9],
    variants: [{ bitrate: 288000, content_type: 'video/mp4', url: 'https://video.twimg.com/clip.mp4' }],
  },
})
media.media_results.result.media_key = media.media_key
const graphql = backend.graphql.bind(backend)
backend.graphql = (op, v, now) => {
  if (op === 'getAltTextPromptPreference' && !retry)
    return { authenticated_user_alt_text_prompt_preference: 'None' }
  if (op === 'TweetDetail')
    return {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-' + quoted.id,
                sortIndex: quoted.id,
                content: {
                  entryType: 'TimelineTimelineItem',
                  __typename: 'TimelineTimelineItem',
                  itemContent: {
                    itemType: 'TimelineTweet',
                    __typename: 'TimelineTweet',
                    tweet_results: { result: clip },
                    tweetDisplayType: 'Tweet',
                  },
                },
              },
            ],
          },
        ],
      },
    }
  if (op === 'CreateTweet')
    return {
      create_tweet: {
        tweet_results: {
          result: tweetResult({
            ...quoted,
            user: viewer,
            id: String(BigInt(quoted.id) + 11n),
            text: v.tweet_text,
          }),
        },
      },
    }
  const result = graphql(op, v, now)
  if (op === 'ListLatestTweetsTimeline' && v.listId === '1000' && !v.cursor) {
    const first = result.list.tweets_timeline.timeline.instructions[0].entries[0].content.itemContent.tweet_results
    first.result = tweetResult({ ...post('list/1000', 0, backend.start), text: 'Clip parent', media: [], quoted })
    const poster = tweetResult({
      ...quoted,
      media: [{ key: 'poster', width: 320, height: 180, id: '123456789123456790' }],
    })
    poster.legacy.extended_entities.media[0].media_url_https = media.media_url_https
    first.result.quoted_status_result.result = poster
  }
  return result
}
const api = []
const ops = [],
  live = new Set()
let peak = 0
const server = await startServer(await readSnapshot(), {
  backend,
  delay: 40,
  observeRequest(url, res) {
    const op = url.pathname.split('/').pop()
    if (url.pathname.startsWith('/i/api/')) api.push(url.pathname.split('/').slice(-2).join('/'))
    if (
      ![
        'HomeTimeline',
        'SearchTimeline',
        'NotificationsTimeline',
        'Bookmarks',
        'HomeLatestTimeline',
        'TweetDetail',
        'CreateTweet',
        'ListLatestTweetsTimeline',
        'ListByRestId',
      ].includes(op)
    )
      return
    ops.push(op)
    if (op === 'ListByRestId' || op === 'CreateTweet') return
    live.add(res)
    peak = Math.max(peak, live.size)
    res.once('close', () => live.delete(res))
  },
})
async function editTiles(app, cmd) {
  await app.evaluate(
    ({ webContents }, code) =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('index.html'))
        .executeJavaScript(code),
    'window.deck.change(' + JSON.stringify(state.decks[0].id) + ',' + JSON.stringify(cmd) + ')',
  )
}
async function layoutTiles(app, run, ready) {
  const deck = state.decks[0],
    [home, a, b] = deck.columns
  const local = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(
      '<body style="margin:0"><button style="width:100%;height:100%" onclick="this.innerText=123">Test</button></body>',
    )
  })
  await new Promise((resolve) => local.listen(0, '127.0.0.1', resolve))
  const web = {
    ...a,
    kind: 'web',
    profile: '',
    url: 'http://127.0.0.1:' + local.address().port + '/',
    id: buildState({ ...presets.light, lists: 4 }, 0).decks[0].columns[4].id,
  }
  try {
    await run(
      `window.original=cols();window.editor=document.querySelector('.deck-compose [contenteditable=true]');cols().forEach((c,i)=>c.scrollTop=${deep ? 2800 : 1050}+90*i)`,
    )
    await wait(1000)
    const marks = await run(
      '__mixed.snapshot().map((p,i)=>{const a=p.items[0],r=cols()[i].getBoundingClientRect();return [a.key,a.top-r.top-r.height/2]})',
    )
    const start = ops.length,
      baseline = server.requests().length,
      apiStart = api.length
    const deckInput = async (selector, drag = 0) => {
      const point = await app.evaluate(async ({ BrowserWindow }, selector) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
        const host = win.contentView.children.find((v) => v.children.some((c) => c.webContents === sharedWC))
        const { x, y } = host.getBounds(),
          v = host.children[0].getBounds()
        const [left, top] = await win.webContents.executeJavaScript(
          '(()=>{const r=document.querySelector(' +
            JSON.stringify(selector) +
            ').getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()',
        )
        return { x: Math.round(left - x - v.x), y: Math.round(top - y - v.y) }
      }, selector)
      assert(
        await run(
          `document.elementsFromPoint(${point.x},${point.y}).every(el=>getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)')`,
        ),
      )
      for (const type of ['mouseDown', 'mouseMove', 'mouseUp']) {
        await app.evaluate((_, event) => sharedWC.sendInputEvent(event), {
          ...point,
          y: point.y + (type === 'mouseDown' ? 0 : drag),
          type,
          button: 'left',
          clickCount: 1,
          modifiers: type === 'mouseMove' ? ['leftbuttondown'] : [],
        })
        await wait(100)
      }
    }
    const change = async (change, cond) => {
      await editTiles(app, change)
      await ready(cond, 12000)
      await wait(1000)
      const result = await run(
        `cols().map((c,i)=>{const t=c.parentElement.getBoundingClientRect(),r=c.getBoundingClientRect(),[key,y]=${JSON.stringify(marks)}[i];return [t.left,t.top,t.width,t.height,__mixed.find(c,key)?.getBoundingClientRect().top-r.top-r.height/2-y,c===original[i]]})`,
      )
      console.log(change.type, result, ops.slice(start))
      assert(result.every((t) => t[5] && Number.isFinite(t[4]) && Math.abs(t[4]) <= 1))
      assert(
        await run(
          'editor===document.querySelector(".deck-compose [contenteditable=true]")&&editor.textContent.includes("Local draft")',
        ),
      )
      assert.deepEqual(ops.slice(start), [])
      assert.deepEqual(
        server
          .requests()
          .slice(baseline)
          .filter((r) => r.operation && r.operation !== 'p2')
          .map((r) => r.operation),
        [],
      )
    }
    await run('window.tileBox=i=>cols()[i].parentElement.getBoundingClientRect();void 0')
    await change(
      { type: 'place-tile', id: b.id, drop: { target: a.id, side: 'below' } },
      'tileBox(2).top>0&&tileBox(2).left===tileBox(1).left',
    )
    await change(
      {
        type: 'resize-tiles',
        sizes: [
          { id: a.id, height: { unit: '%', value: 40 } },
          { id: b.id, height: { unit: '%', value: 60 } },
        ],
      },
      'tileBox(1).height<tileBox(2).height*0.8',
    )
    const previous = await run('tileBox(1).height')
    await deckInput('.tile-divider', 32)
    await ready('tileBox(1).height>' + (previous + 20), 4000)
    await wait(700)
    await change({ type: 'add-column', column: web, after: home.id }, 'tileBox(1).left>tileBox(0).right+100')
    const info = await app.evaluate(async ({ BrowserWindow, webContents }, url) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('index.html'))
      const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)
      const list = win.contentView.children
      const find = (w) => list.findIndex((v) => v.children.some((c) => c.webContents === w))
      const layer = find(wc),
        shared = find(sharedWC)
      if (!wc || layer < 0) return null
      const box = list[layer].getBounds()
      wc.sendInputEvent({ type: 'mouseDown', x: 40, y: 40, button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x: 40, y: 40, button: 'left', clickCount: 1 })
      return {
        layer,
        shared,
        box,
        count: webContents.getAllWebContents().filter((w) => w.getURL().startsWith('https://x.com/')).length,
      }
    }, web.url)
    console.log('layers', info)
    assert(info?.shared >= 0 && info.layer > info.shared && info.count === 1)
    await until(
      () =>
        app.evaluate(
          ({ webContents }, url) =>
            webContents
              .getAllWebContents()
              .find((w) => w.getURL() === url)
              .executeJavaScript('document.body.innerText.includes("123")'),
          web.url,
        ),
      'Web click',
    )
    await deckInput('.web-address')
    assert(
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes('index.html'))
          .webContents.executeJavaScript('document.activeElement.matches(".web-address")'),
      ),
    )
    console.log('layout API', api.slice(apiStart))
    if (process.argv.includes('--inplace')) {
      await run('cols().forEach(c=>c.scrollTop=0)')
      await wait(850)
      return
    }
    await change(
      { type: 'place-tile', id: web.id, drop: { target: a.id, side: 'below' } },
      'tileBox(2).top>tileBox(1).bottom+100',
    )
    await change({ type: 'remove-column', id: web.id }, 'tileBox(1).bottom===tileBox(2).top')
    await change(
      { type: 'place-tile', id: b.id, drop: { target: a.id, side: 'after' } },
      'tileBox(2).top===0&&tileBox(2).left>tileBox(1).left',
    )
    await run('cols().forEach(c=>c.scrollTop=0)')
    await wait(850)
  } finally {
    local.close()
  }
}
async function duplicateTiles(app, run, ready) {
  const [home, list] = state.decks[0].columns
  const copy = (t) => ({ ...t, composer: false, sidebar: false, id: crypto.randomUUID() })
  const twin = copy(list),
    second = copy(home)
  const check = async (cmd, expr) => {
    const start = ops.length
    await editTiles(app, cmd)
    await ready(expr)
    await wait(800)
    console.log(cmd.type, await run('cols().map(c=>c.scrollTop)'), ops.slice(start))
    assert.deepEqual(ops.slice(start), [])
    assert(
      await run(
        'cols().slice(0,3).every((c,i)=>c===original[i])&&editor===document.querySelector(".deck-compose [contenteditable=true]")&&editor.textContent.includes("Local draft")',
      ),
    )
  }
  await run(
    'window.original=cols();window.editor=document.querySelector(".deck-compose [contenteditable=true]");cols()[0].scrollTop=620;cols()[1].scrollTop=970',
  )
  await wait(750)
  await check({ type: 'add-column', column: twin }, 'cols().length===4&&!!cols()[3].querySelector("article")')
  await check({ type: 'add-column', column: second }, 'cols().length===5&&!!cols()[4].querySelector("article")')
  assert(
    await run(
      'rows[0].id===rows[4].id&&rows[1].id===rows[3].id&&cols()[0].scrollTop>0&&cols()[1].scrollTop>0&&cols()[3].scrollTop===0&&cols()[4].scrollTop===0',
    ),
  )
  await run('cols()[4].scrollTop=1230')
  await wait(700)
  const reading = await run('__mixed.snapshot().map(s=>s.items[0]??null)')
  await check(
    { type: 'edit-column', id: second.id, patch: { homeTab: 'forYou' } },
    'rows[4].id!==rows[0].id&&!!cols()[4].querySelector("article")',
  )
  await check({ type: 'edit-column', id: second.id, patch: { homeTab: 'following' } }, 'rows[4].id===rows[0].id')
  const delta = await run(
    `cols().map((c,i)=>{const a=${JSON.stringify(reading)}[i];return a?__mixed.find(c,a.key)?.getBoundingClientRect().top-a.top:0})`,
  )
  console.log('tab deltas', delta)
  assert(delta.every((d) => Number.isFinite(d) && Math.abs(d) <= 1))

  await check({ type: 'remove-column', id: second.id }, 'cols().length===4')
  await check({ type: 'remove-column', id: twin.id }, 'cols().length===3')
  if (process.argv.includes('--extra')) {
    const samples = buildState({ ...presets.light, notifications: 1, bookmarks: 1, searches: 1 }, 0).decks[0]
      .columns
    for (const kind of ['search', 'bookmarks', 'notifications']) {
      const first = copy(samples.find((c) => c.kind === kind)),
        next = copy(first)
      await editTiles(app, { type: 'add-column', column: first })
      await ready('cols().length===4&&!!cols()[3].querySelector("article")')
      await wait(700)
      await check(
        { type: 'add-column', column: next },
        'cols().length===5&&rows[4].id===rows[3].id&&!!cols()[4].querySelector("article")',
      )
      await check({ type: 'remove-column', id: first.id }, 'cols().length===4')
      await check({ type: 'remove-column', id: next.id }, 'cols().length===3')
    }
  }
  await run('cols().forEach(c=>c.scrollTop=0)')
  await wait(650)
}
async function changeTiles(app, run, ready) {
  const deck = state.decks[0]
  const [home] = deck.columns
  const added = buildState({ ...presets.light, notifications: 0, lists: 3 }, 0).decks[0].columns[3]
  await run(
    `window.original=cols();window.editor=document.querySelector('.deck-compose [contenteditable=true]');cols().forEach((c,i)=>c.scrollTop=${deep ? 2800 : 1050}+90*i)`,
  )
  await wait(1100)
  await run(
    `window.marks=cols().map(c=>{const mid=c.getBoundingClientRect().top+c.clientHeight/2;return __mixed.measure(c).find(e=>e.bottom>mid)}); void 0`,
  )
  const change = async (cmd, order, expected = []) => {
    const start = server.requests().length,
      apiStart = api.length
    await editTiles(app, cmd)
    await ready(
      `cols().length===${order.length}&&${JSON.stringify(order)}.every((j,i)=>j<0?cols()[i].querySelector("article"):cols()[i]===original[j])`,
      18000,
    )
    await wait(900)
    const deltas = await run(
      'original.flatMap((c,i)=>c.isConnected?[__mixed.find(c,marks[i].key)?.getBoundingClientRect().top-marks[i].top]:[])',
    )
    const events = server
      .requests()
      .slice(start)
      .filter((r) => r.operation !== 'p2')
      .map((r) => r.operation || r.type)
    console.log(
      cmd.type,
      order,
      deltas,
      events,
      api.slice(apiStart),
      await run('[paths,location.pathname,cols().map(c=>c.getBoundingClientRect().left)]'),
    )
    assert(deltas.every((d) => Number.isFinite(d) && Math.abs(d) <= 1))
    assert(
      await run(
        'editor===document.querySelector(".deck-compose [contenteditable=true]")&&editor.textContent.includes("Local draft")',
      ),
    )
    assert.equal(deltas.length, order.filter((i) => i >= 0).length)
    assert.deepEqual(events, expected)
    if (events.length) {
      const target = new URL(cmd.column.url)
      assert.equal(
        await run('location.pathname'),
        target.pathname === '/i/bookmarks' || target.pathname === '/bookmarks' ? '/i/history' : target.pathname,
      )
      if (cmd.column.kind === 'lists')
        assert.equal(
          server
            .requests()
            .slice(start)
            .find((r) => r.operation === 'ListLatestTweetsTimeline').variables.listId,
          target.pathname.split('/').at(-1),
        )
    }
    assert(
      await run(
        'cols().every((c,i)=>!i||c.getBoundingClientRect().left>cols()[i-1].getBoundingClientRect().left)',
      ),
    )
  }
  await change(
    { type: 'add-column', column: added, after: home.id },
    [0, -1, 1, 2],
    ['ListLatestTweetsTimeline', 'ListByRestId'],
  )
  await change({ type: 'move-column', id: home.id, to: 2 }, [-1, 1, 0, 2])
  await change({ type: 'remove-column', id: added.id }, [1, 0, 2])
  await change({ type: 'move-column', id: home.id, to: 0 }, [0, 1, 2])
  if (process.argv.includes('--extra')) {
    const sample = buildState({ ...presets.light, notifications: 1, bookmarks: 1, searches: 1 }, 0).decks[0]
      .columns
    for (const kind of ['search', 'bookmarks', 'notifications']) {
      const column = { ...sample.find((t) => t.kind === kind), id: added.id }
      await change(
        { type: 'add-column', column },
        [0, 1, 2, -1],
        {
          search: ['SearchTimeline'],
          bookmarks: ['Bookmarks'],
          notifications: ['NotificationsTimeline', 'ViewerBadgeCounts'],
        }[kind],
      )
      await change({ type: 'remove-column', id: added.id }, [0, 1, 2])
    }
  }
  if (process.argv.includes('--shrink')) {
    const [, first, second] = deck.columns
    await change({ type: 'remove-column', id: second.id }, [0, 1])
    await change({ type: 'remove-column', id: first.id }, [0])
    await change({ type: 'add-column', column: first }, [0, -1])
    await change({ type: 'add-column', column: second }, [0, -1, -1])
  }
  await run('cols().forEach(c=>c.scrollTop=0)')
  await wait(800)
}
async function switchSettings({ app, run, ready, mouse, ops, server }) {
  const deck = state.decks[0]
  const initialOps = ops.length
  assert.deepEqual(ops, [
    'HomeTimeline',
    'ListLatestTweetsTimeline',
    'ListByRestId',
    'ListLatestTweetsTimeline',
    'ListByRestId',
  ])
  const requests = server.requests().length
  const edit = async (i, patch, condition) => {
    const before = server.requests().length
    const apiStart = api.length
    await run('window.samples=cols().map(c=>c.querySelector("article"));void 0')
    await app.evaluate(
      ({ webContents }, code) =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL().includes('index.html'))
          .executeJavaScript(code),
      'window.deck.change(' +
        JSON.stringify(deck.id) +
        ',' +
        JSON.stringify({ type: 'edit-column', id: deck.columns[i].id, patch }) +
        ')',
    )
    await ready(condition, 6000)
    await wait(850)
    const events = server
      .requests()
      .slice(before)
      .map((x) => x.operation || x.type)
      .filter(Boolean)
    console.log(
      'change',
      i,
      patch,
      events,
      await run('[rows[0].id,cols().map(c=>c.scrollTop),cols().map((c,i)=>c===original[i])]'),
    )
    assert(await run('cols().every((c,i)=>c===original[i])'))
    assert(await run('cols().every((c,i)=>i===' + i + ' || c.querySelector("article")===samples[i])'))
    console.log(
      'API',
      api.slice(apiStart),
      server
        .requests()
        .slice(before)
        .map((r) => r.variables?.cursor),
      await run('location.pathname'),
    )
  }
  const mark = () =>
    run(
      `cols().map(c=>{const line=c.getBoundingClientRect().top+c.clientHeight/2;const a=__mixed.measure(c).find(a=>a.bottom>line);return [a.key,a.top]})`,
    )
  const check = async (marks) => {
    const deltas = await run(
      `cols().map((c,i)=>{const pair=${JSON.stringify(marks)}[i];return pair?__mixed.find(c,pair[0])?.getBoundingClientRect().top-pair[1]:0})`,
    )
    console.log('delta', deltas)
    assert(deltas.every((d) => Number.isFinite(d) && Math.abs(d) <= 1))
    assert(
      await run(
        'document.querySelector(".deck-compose [contenteditable=true]")===editor&&editor.textContent.includes("Local draft")',
      ),
    )
  }
  await wait(800)
  await run('window.original=cols();void 0')
  await edit(0, { composer: true }, '!!document.querySelector(".deck-compose [contenteditable=true]")')
  await mouse('.deck-compose [contenteditable=true]')
  await app.evaluate(() => sharedWC.insertText('Local draft'))
  await ready(
    '!!(window.editor=document.querySelector(".deck-compose [contenteditable=true]"))&&editor.textContent.includes("Local draft")',
  )
  await run('cols().forEach((c,i)=>c.scrollTop=' + (deep ? 2800 : 1050) + '+i*90)')
  await wait(900)
  const first = await mark()
  await edit(0, { composer: false }, '!!document.querySelector(".deck-compose[hidden]")')
  await check(first)
  await edit(0, { composer: true }, '!!document.querySelector(".deck-compose:not([hidden])")')
  await check(first)
  await edit(1, { sidebar: true }, '!!cols()[1].parentElement.querySelector(".deck-side header")')
  await check(first)
  await edit(1, { sidebar: false }, '!cols()[1].parentElement.querySelector(".deck-side")')
  await check(first)
  await edit(0, { sidebar: true }, '!!cols()[0].parentElement.querySelector(".deck-side header")')
  await check(first)
  const following = 'rows[0].id.includes("following")&&!!cols()[0].querySelector("article")'
  await edit(0, { homeTab: 'following' }, following)
  await check([null, ...first.slice(1)])
  await run('cols()[0].scrollTop=' + (deep ? 2350 : 840))
  await wait(850)
  const second = await mark()
  await edit(0, { homeTab: 'forYou' }, '!rows[0].id.includes("following")')
  await check(first)
  await edit(0, { homeTab: 'following' }, following)
  await check(second)
  assert.deepEqual(ops.slice(initialOps), ['HomeLatestTimeline'])
  assert.deepEqual(
    server
      .requests()
      .slice(requests)
      // The SPA also sends periodic /ces/p2 events independently of the timeline.
      .filter((x) => x.operation !== 'p2')
      .map((x) => x.operation || x.type),
    retry ? ['getAltTextPromptPreference', 'HomeLatestTimeline'] : ['HomeLatestTimeline'],
  )
  await run('cols().forEach(c=>c.scrollTop=0)')
  await wait(650)
}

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

  app.process().stderr.on('data', (d) => {
    if (/Shared|TypeError|Error:/.test(String(d))) console.log(String(d).slice(-600))
  })
  const use = async (path) =>
    until(
      () =>
        app.evaluate(({ webContents }, path) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL().startsWith('https://x.com/' + path))
          if (!wc) return false
          globalThis.sharedWC = wc
          return true
        }, path),
      'view ' + path,
    )
  const run = (code) => app.evaluate((_, script) => sharedWC.executeJavaScript(script), code)
  const ready = (expr, ms = 12000) => until(() => run(expr), expr, ms)
  await use(legacy ? 'home' : '')
  const initial = [
    'HomeTimeline',
    'HomeLatestTimeline',
    'ListLatestTweetsTimeline',
    'ListByRestId',
    'ListLatestTweetsTimeline',
    'ListByRestId',
  ]
  if (!legacy) {
    await ready(
      'window.cols?.().length===3 && cols().every(c=>c.querySelector("article")) && chromeReady()',
      25000,
    )
    if (!switching) {
      assert.match(await run('rows[0].id'), /following/)
      assert.deepEqual(ops, initial)
      assert.equal(await run('document.querySelectorAll(".deck-compose").length'), 1)
      assert.equal(await run('document.querySelectorAll(".deck-side").length'), 1)
    }
  } else
    await ready(
      'document.querySelector("[role=tab][aria-selected=true]")?.textContent.includes("フォロー中")',
      22000,
    )
  const compose = legacy ? 'main' : '.deck-compose'
  const side = legacy ? 'header[role=banner]' : '.deck-side'
  const draft = `document.querySelector("${compose} [contenteditable=true]")?.innerText.includes("Local draft")`
  const mouse = async (selector) => {
    const pos = await ready(
      `(()=>{const el=document.querySelector('${selector}');if(!el)return false;const r=el.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);return el.contains(document.elementFromPoint(x,y))&&{x,y}})()`,
    )
    await app.evaluate((_, pos) => {
      sharedWC.focus()
      for (const type of ['mouseMove', 'mouseDown', 'mouseUp'])
        sharedWC.sendInputEvent({ type, ...pos, button: 'left', clickCount: 1 })
    }, pos)
  }
  if (switching) await switchSettings({ app, run, ready, mouse, ops, server })
  else {
    await mouse(compose + ' [contenteditable=true]')
    await app.evaluate(() => sharedWC.insertText('Local draft'))
  }
  await ready(draft)
  if (process.argv.includes('--layout')) await layoutTiles(app, run, ready)
  if (process.argv.includes('--duplicates')) await duplicateTiles(app, run, ready)
  if (process.argv.includes('--tiles')) await changeTiles(app, run, ready)
  console.log('input OK')
  backend.clip = Buffer.from(
    await run(`(async()=>{
    const c=document.createElement('canvas');c.width=160;c.height=90
    const ctx=c.getContext('2d'),stream=c.captureStream(15)
    const timer=setInterval(()=>{ctx.fillStyle='#26ab54';ctx.fillRect(0,0,160,90)},50)
    const movie=await new Promise(resolve=>{
      const recorder=new MediaRecorder(stream,{mimeType:'video/mp4'})
      recorder.ondataavailable=e=>resolve(e.data)
      recorder.start();setTimeout(()=>recorder.stop(),1800)
    })
    clearInterval(timer);stream.getTracks().forEach(t=>t.stop())
    return [...new Uint8Array(await movie.arrayBuffer())]
  })()`),
  )
  if (legacy) await use('i/lists/1000')
  else {
    await run('cols()[2].scrollTop=460;cols()[1].scrollTop=40')
    await wait(500)
  }
  const before = legacy ? [] : await run('cols().map(c=>c.scrollTop)')
  await mouse((legacy ? '' : '[data-shared-tile="1"] ') + 'article div[role=link] .deck-enlarge')
  await ready('document.querySelector("video:popover-open")?.videoWidth===160', 14000)
  assert(await run('!document.querySelector("video:popover-open").paused'))
  if (!legacy) assert(await run('!!document.querySelector("[data-deck-detail] video:popover-open")'))
  assert((await run('location.pathname')).endsWith('/status/' + quoted.id))
  await app.evaluate(() => {
    for (const type of ['keyDown', 'keyUp']) sharedWC.sendInputEvent({ type, keyCode: 'Escape' })
  })
  await ready('!document.querySelector("#deck-media,[data-deck-detail]")')
  assert.equal(await run('location.pathname'), '/i/lists/1000')
  if (!legacy) {
    assert.deepEqual(await run('cols().map(c=>c.scrollTop)'), before)
    if (!switching && !process.argv.includes('--tiles') && !process.argv.includes('--duplicates'))
      assert.deepEqual(ops, [...initial, 'TweetDetail'])
    assert(before[1] > 0 && before[2] > 0)
  } else await use('home')
  assert(await run(draft))
  await mouse(compose + ' [data-testid=tweetButtonInline]')
  await until(() => ops.includes('CreateTweet'), 'mock submit')
  await ready('!' + draft)
  assert.equal(server.requests().find((r) => r.operation === 'CreateTweet')?.variables?.tweet_text, 'Local draft')
  assert.equal(ops.filter((o) => o === 'CreateTweet').length, 1)
  if (!legacy) {
    assert.equal(await run('location.pathname'), '/home')
    await run('__mixed.refresh(0)')
    assert.equal(ops.at(-1), 'HomeLatestTimeline')
    await run('__mixed.select(1)')
  }
  await mouse(side + ' a[href="/home"]')
  await ready('location.pathname==="/home"')
  await wait(500)
  if (switching && deep) {
    const count = server.requests().length
    await run('cols()[1].scrollTop=cols()[1].scrollHeight')
    await until(
      () =>
        server
          .requests()
          .slice(count)
          .some(
            (r) =>
              r.operation === 'ListLatestTweetsTimeline' &&
              r.variables?.listId === '1000' &&
              r.variables?.cursor?.startsWith('bottom:'),
          ),
      'reader paging',
    )
    assert.equal(await run('location.pathname'), '/i/lists/1000')
    await wait(500)
  }
  if (process.argv.includes('--home')) {
    const home = state.decks[0].columns[0]
    await run('window.leftLists=cols().slice(1);void 0')
    const start = ops.length
    await editTiles(app, { type: 'remove-column', id: home.id })
    await ready('cols().length===2&&cols().every((c,i)=>c===leftLists[i])')
    await wait(700)
    await editTiles(app, { type: 'add-column', column: home })
    await ready(
      'cols().length===3&&leftLists.every((c,i)=>c===cols()[i])&&chromeReady()&&rows[2].id.includes("following")',
      18000,
    )
    await wait(650)
    console.log('home restored', ops.slice(start))
    assert(ops.slice(start).every((op) => op === 'HomeLatestTimeline'))
    await run('__mixed.refresh(1)')
    assert.equal(
      server
        .requests()
        .filter((r) => r.operation === 'ListLatestTweetsTimeline')
        .at(-1).variables.listId,
      '1001',
    )
    assert.equal(await run('location.pathname'), '/i/lists/1001')
  }
  if (process.argv.includes('--duplicates')) {
    const twin = { ...state.decks[0].columns[1], id: crypto.randomUUID() }
    const n = ops.length
    await editTiles(app, { type: 'add-column', column: twin })
    await ready('cols().length===4&&!!cols()[3].querySelector("article")')
    await wait(800)
    assert.deepEqual(ops.slice(n), [])
    const before = server.requests().length
    await run(
      'for(const i of [1,3]){const c=cols()[i];c.dispatchEvent(new WheelEvent("wheel"));c.scrollTop=c.scrollHeight}',
    )
    await until(
      () =>
        server
          .requests()
          .slice(before)
          .some((r) => r.variables?.cursor?.startsWith('bottom:')),
      'paging',
    )
    await wait(1000)
    const cursors = server
      .requests()
      .slice(before)
      .filter((r) => r.operation === 'ListLatestTweetsTimeline')
      .map((r) => r.variables.cursor)
    console.log('concurrent paging', cursors)
    assert.equal(cursors.length, 1)
  }
  if (!legacy) assert.equal(peak, 1)
  console.log({ legacy, ops, peak, before })
} catch (error) {
  console.log(ops, await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((w) => w.getURL())))
  throw error
} finally {
  await app?.close()
  server.close()
}
