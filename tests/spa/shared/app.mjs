import { mkdtemp, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { executables, startApp, stop, tiles, writeProfile } from '../apps.mjs'
import { buildState, presets } from '../scenarios.mjs'
import { readSnapshot } from '../snapshot.mjs'
import { startServer } from '../server.mjs'
import { connect, targets, until } from '../devtools.mjs'
import assert from 'node:assert/strict'
import { Backend } from '../responses.mjs'
const restoreHome = process.argv.some((a) => a.startsWith('--restore-home='))
const restoreMode = process.argv.find((a) => /^--restore-(lists|home)=/.test(a))?.split('=')[1]
const duplicates = !!restoreMode || process.argv.includes('--duplicates')
const filters = process.argv.includes('--filters')
const following = process.argv.includes('--following')
const mixed = process.argv.includes('--mixed')
const broken = process.argv.includes('--broken')
const individualRecovery = process.argv.includes('--individual-recovery')
const state = buildState(
  mixed ? { ...presets.light, lists: 1, searches: 2, bookmarks: 1 } : { ...presets.light, notifications: 0 },
  0,
)
const columns = state.decks[0].columns
if (mixed) {
  columns.push({
    ...columns[1],
    kind: 'mentions',
    url: 'https://x.com/notifications/mentions',
    id: crypto.randomUUID(),
  })
}
if (following) Object.assign(columns[0], { homeTab: 'following', sidebar: true, composer: true })
if (duplicates) {
  columns[2].url = columns[1].url
  columns[2].refreshSeconds = 90
  columns.push({ ...columns[0], id: crypto.randomUUID(), composer: false, sidebar: false })
}
const stacked = process.argv.includes('--stacked')
if (stacked) {
  for (const [i, t] of columns.slice(1, 3).entries())
    Object.assign(t, { stack: columns[1].id, width: columns[1].width, height: { unit: '%', value: i ? 60 : 40 } })
}
const count = columns.length
if (!mixed && !individualRecovery) columns[1].refreshSeconds = duplicates ? 8 : 5
if (duplicates)
  for (const c of columns.slice(1, 3)) c.overrides = { active: { refreshSeconds: c.refreshSeconds }, paused: {} }
if (restoreMode) for (const c of columns.slice(1, 3)) c.refreshSeconds = c.overrides.active.refreshSeconds = 0
if (restoreHome) {
  const [home, list, otherList, otherHome] = columns
  columns.splice(0, 4, list, home, otherHome, otherList)
}
state.prefs.sharedSpa = !individualRecovery
const block = { id: crypto.randomUUID(), pattern: 'DeckBlocked', ignoreCase: false }
const allow = { id: crypto.randomUUID(), pattern: 'DeckAllowed', ignoreCase: false, priority: true }
const custom = { images: { blur: true, shrink: true }, wordIds: [block.id, allow.id], showReposts: false }
if (filters) {
  Object.assign(state.prefs, {
    hideAds: true,
    mediaViewer: true,
    download: true,
    prior: true,
    blockedWords: [block],
    allowedWords: [allow],
    fontSize: 17,
    widePostText: true,
  })
  Object.assign(columns[1], custom)
  if (duplicates) Object.assign(columns[0], custom)
}
// Deliver the same posts under two distinct list routes.
class SamePosts extends Backend {
  about = '<main><div>Account based in</div><div>Japan</div></main>'
  source(name, interval) {
    if (!name.startsWith('list/') && !(duplicates && name.startsWith('Home'))) return super.source(name, interval)
    const source = super.source('list/1000', interval)
    if (!Object.hasOwn(source, 'at')) {
      const at = source.at.bind(source)
      source.at = (i) => {
        const post = at(i)
        if (i === 0) post.text = 'DeckBlocked DeckAllowed'
        if (i === -1) post.text = 'DeckBlocked'
        if (i === -2) post.text = 'これは日本語です'
        return post
      }
    }
    return source
  }
}
function inspectPosts(home = false) {
  return cols()
    .filter((_, i) => (home ? i === 0 || i === 3 : i === 1 || i === 2))
    .map((c) => {
      const find = (text) =>
        [...c.querySelectorAll('[data-testid=tweetText]')].find((e) => e.textContent.trim() === text)
      const post = find('DeckBlocked DeckAllowed')
      const photo = post?.closest('article').querySelector('[data-testid=tweetPhoto]')
      const hidden = find('DeckBlocked')
      return (
        photo &&
        hidden && {
          link: post.closest('article').querySelector('time').closest('a').pathname,
          enlarge: !!photo.querySelector('.deck-enlarge'),
          width: photo.getBoundingClientRect().width,
          blur: getComputedStyle(photo, '::after').backdropFilter,
          font: getComputedStyle(post).fontSize,
          wide: !!post.closest('[data-deck-wide]'),
          blocked: !hidden.getClientRects().length,
        }
      )
    })
}
async function checkPosts(enabled, home = false) {
  let result
  try {
    await until(
      async () => {
        result = await page.evaluate('(' + inspectPosts + ')(' + home + ')')
        const [a, b] = result
        return (
          a &&
          b &&
          a.link === b.link &&
          a.font === '17px' &&
          a.wide &&
          a.enlarge &&
          b.enlarge &&
          a.blocked === enabled &&
          b.blocked === (duplicates && enabled) &&
          a.blur === (enabled ? 'blur(14px)' : 'none') &&
          b.blur === 'none' &&
          a.width > 0 &&
          Math.abs(a.width / b.width - (enabled ? 0.5 : 1)) < 0.08
        )
      },
      'scoped post settings',
      5000,
    )
  } finally {
    console.log('post settings', result)
  }
}
class RecoveryTimeline extends Backend {
  target = null
  foundTarget = false
  pagesPastTarget = 0
  deleted = null
  removed = 0
  page(source, variables, now, wrap) {
    const home = restoreHome && source.source === 'HomeTimeline'
    // Replay a fixed ranked feed. Preserve the head, tail and cursor sort keys.
    const result = super.page(source, variables, home ? source.start : now, wrap)
    if (home) {
      const entries = result.instructions[0].entries
      const count = entries.filter((e) => e.entryId.startsWith('tweet-')).length
      for (let i = 1; i + 1 < count - 1; i += 2) {
        const a = entries[i],
          b = entries[i + 1]
        entries[i] = { ...b, sortIndex: a.sortIndex }
        entries[i + 1] = { ...a, sortIndex: b.sortIndex }
      }
    }
    if (this.target && source.source === (restoreHome ? 'HomeTimeline' : 'list/1000')) {
      if (this.foundTarget) this.pagesPastTarget++
      if (result.instructions[0].entries.some((e) => e.entryId === this.target)) this.foundTarget = true
      if (!this.deleted) return result
      const batch = result.instructions[0]
      const kept = batch.entries.filter((e) => e.entryId !== this.deleted)
      this.removed += batch.entries.length - kept.length
      batch.entries = kept
    }
    return result
  }
}
const recoveryTimeline = restoreMode ? new RecoveryTimeline() : undefined

// A jump to the estimated bottom can take several layout passes before the
// virtualizer requests a page. Scroll once and wait for that page to render.
async function scrollOnePage(op) {
  const start = network.length
  const before = await page.evaluate(`(() => {
    const c = cols()[1]
    const count = __mixed.ids(1).length
    c.dispatchEvent(new WheelEvent("wheel"))
    c.scrollTop = c.scrollHeight
    return count
  })()`)
  let height
  await until(
    async () => {
      if (network.length === start) return false
      assert.deepEqual(network.slice(start), [op])
      if (live.size) return false
      const [count, next, selected] = await page.evaluate(
        '[__mixed.ids(1).length,cols()[1].scrollHeight,location.pathname===paths[1]]',
      )
      if (count <= before || !selected) return false
      const stable = next === height
      height = next
      return stable
    },
    'one completed ' + op + ' page and stable scroll height',
    8000,
    100,
  )
  assert.deepEqual(network.slice(start), [op])
}

async function testTimelineRecovery() {
  const gone = ['shallow', 'deep'].indexOf(restoreMode)
  assert(gone >= 0 || restoreMode === 'keep')
  if (restoreHome)
    assert(
      await page.evaluate(
        'rows[1].id===rows[2].id&&paths[1]==="/home"&&__mixed.ids(1).some((id,i,ids)=>i>0&&BigInt(id.slice(6))>BigInt(ids[i-1].slice(6)))',
      ),
    )
  const op = restoreHome ? 'HomeTimeline' : 'ListLatestTweetsTimeline'
  for (let i = 0; i < 5; i++) await scrollOnePage(op)
  const netBefore = network.length
  await page.evaluate('cols()[2].scrollTop=24900;cols()[1].scrollTop=7100')
  await wait(1900)
  const anchors = await page.evaluate(
    'cols().slice(1,3).map(c=>{const item=__mixed.measure(c).find(x=>x.bottom>c.getBoundingClientRect().top+c.clientHeight/2);return {key:item.key,top:item.top,y:c.scrollTop}})',
  )
  console.log('BEFORE', JSON.stringify(anchors), network.slice(netBefore))
  assert(anchors[0].y > 3000 && anchors[0].y < 10000 && anchors[1].y > 17000 && anchors[0].key !== anchors[1].key)

  assert.equal(network.length, netBefore)
  recoveryTimeline.target = anchors[1].key
  if (gone >= 0) recoveryTimeline.deleted = anchors[gone].key
  const offset2 = network.length,
    logAt = server.requests().length,
    at = Date.now()
  void page.send('Page.crash').catch(() => {})
  await wait(1700)
  page = await until(shared, 'restarted', 35000, 200)
  await until(() => page.evaluate('window.columnRecovery'), 'alignment', 17000)
  const check = () =>
    page.evaluate(
      'cols().slice(1,3).map((c,i)=>{const a=' +
        JSON.stringify(anchors) +
        '[i],el=__mixed.find(c,a.key);return [c.scrollTop,el?.getClientRects().length?el.getBoundingClientRect().top-a.top:null,__mixed.ids(1+i).includes(a.key)]})',
    )
  const first = await check(),
    ms = Date.now() - at
  const status = await page.evaluate('window.columnRecovery')
  await wait(9300)
  const last = await check()
  const ops = network.slice(offset2)
  const reads = server
    .requests()
    .slice(logAt)
    .filter((r) => r.operation === op)
    .map((r) => [r.variables.listId ?? 'home', r.variables.cursor ?? 'initial'])
  console.log(
    'RESTORED',
    JSON.stringify({
      gone,
      removed: recoveryTimeline.removed,
      status,
      ms,
      first,
      last,
      ops: ops.map((x) => (x === 'ListLatestTweetsTimeline' ? 'L' : x)),
      reads,
      peak,
      path: await page.evaluate('location.pathname'),
      pages: (await tiles(port)).length,
    }),
  )
  assert.equal(peak, 1)
  assert.deepEqual(ops.slice(0, 3), ['HomeTimeline', 'ListLatestTweetsTimeline', 'ListByRestId'])
  assert(ops.slice(3).every((x) => x === op))
  assert.equal(new Set(reads.map((x) => JSON.stringify(x))).size, reads.length)
  assert.equal(recoveryTimeline.removed, gone < 0 ? 0 : 1)
  assert(recoveryTimeline.foundTarget)
  assert.equal(recoveryTimeline.pagesPastTarget, 0)
  assert.deepEqual(
    status.slice(1, 3),
    [0, 1].map((i) => (i === gone ? (restoreHome ? 'neighbors' : 'time') : 'restored')),
  )
  assert.equal((await tiles(port)).length, 1)
  assert.equal(await page.evaluate('location.pathname'), restoreHome ? '/home' : '/i/lists/1000')
  assert(
    [first, last].every((data) =>
      data.every(([y, d, found], i) =>
        i === gone ? y === 0 && !found : found && Number.isFinite(d) && Math.abs(d) <= 1,
      ),
    ),
  )
}
const dir = await mkdtemp(process.cwd() + '/.test-spa/desktop-')
const air = process.argv.find((a) => a.startsWith('--air='))?.slice(6)
const app = air ? 'air' : 'electron'
await writeProfile(app, dir, state, [{ x: 0, y: 0, width: 1280, height: 840 }])
const network = [],
  live = new Set()
const sources = []
let peak = 0
const snapshot = await readSnapshot()
// An ambiguous chunk registry must leave the official app usable.
if (broken)
  snapshot.shell.page = snapshot.shell.page.replace(
    '/*STATE*/',
    'window.webpackChunkTest=Object.assign([],{push(){}});/*STATE*/',
  )
const server = await startServer(snapshot, {
  delay: 40,
  backend: recoveryTimeline ?? (filters ? new SamePosts() : undefined),
  observeRequest(url, response) {
    const op = url.pathname.split('/').pop()
    if (
      ![
        'HomeTimeline',
        'HomeLatestTimeline',
        'ListLatestTweetsTimeline',
        'ListByRestId',
        'SearchTimeline',
        'NotificationsTimeline',
        'Bookmarks',
      ].includes(op)
    )
      return
    network.push(op)
    if (individualRecovery && op !== 'ListByRestId') {
      const id = JSON.parse(url.searchParams.get('variables') ?? '{}').listId
      sources.push([id ? 'https://x.com/i/lists/' + id : 'https://x.com/home', response.req.headers.referer])
    }
    if (op === 'ListByRestId') return
    live.add(response)
    peak = Math.max(peak, live.size)
    response.once('close', () => live.delete(response))
  },
})
const executable = (await executables(air ? { air } : { electron: '.' }))[app]
const { process: child, debugPort: port } = await startApp(app, executable, dir, server)
const pages = () => tiles(port)
let page, shell
const shared = async () => {
  const list = await pages()
  if (list.length !== 1) return
  const c = await connect(list[0].webSocketDebuggerUrl)
  try {
    if (await c.evaluate('window.cols?.().length===' + count + '&&cols().every(c=>c.querySelector("article"))'))
      return c
  } catch {}
  c.close()
}
async function individual() {
  const actual = await pages()
  if (actual.length < (mixed ? 4 : 3)) return false
  for (const t of actual) {
    const c = await connect(t.webSocketDebuggerUrl)
    try {
      if (!(await c.evaluate('!!document.querySelector("article")&&!window.__mixed'))) return false
    } catch {
      return false
    } finally {
      c.close()
    }
  }
  return true
}
try {
  await wait(1800)
  if (individualRecovery) {
    assert(air, 'Individual renderer recovery requires --air')
    await until(individual, 'individual columns')
    const initial = sources.length
    const clients = await Promise.all((await pages()).map((t) => connect(t.webSocketDebuggerUrl)))
    try {
      for (const client of clients) void client.send('Page.crash').catch(() => {})
      await until(() => sources.length >= initial + count && individual(), 'automatic individual recovery')
    } finally {
      for (const client of clients) client.close()
    }
    assert.equal(peak, 1)
    assert.deepEqual(
      sources
        .slice(initial)
        .map(([url]) => url)
        .sort(),
      columns.map((c) => c.url).sort(),
    )
    assert(sources.every(([url, ref]) => url === ref))
    console.log('individual renderer recovery OK')
  } else if (restoreMode) {
    page = await until(shared, 'shared tiles', 38000, 300)
    await testTimelineRecovery()
  } else if (broken) {
    await until(individual, 'detection fallback')
    assert.equal(peak, 1)
    assert(server.requests().filter((x) => x.type === 'document' && x.url === 'https://x.com/home').length >= 2)
    console.log('detection fallback OK')
  } else {
    page = await until(shared, 'shared tiles', 38000, 300)
    console.log(await page.evaluate('__mixed.detail()'))
    const home = (await targets(port)).find((t) => t.url.startsWith('file:') && t.url.includes('index.html'))
    shell = await connect(home.webSocketDebuggerUrl)
    const enabled = () => shell.evaluate('(async()=> (await window.deck.boot()).state.prefs.sharedSpa)()')
    assert.equal(await enabled(), true)
    await until(
      async () => {
        const widths = await shell.evaluate(
          'Array.from(document.querySelectorAll(".web"),e=>{const r=e.getBoundingClientRect();return Math.round(r.right)-Math.round(r.left)})',
        )
        const rendered = await page.evaluate(
          'cols().map(c=>c.getBoundingClientRect().width+(c.parentElement.querySelector(".deck-side")?.getBoundingClientRect().width??0))',
        )
        return rendered.every((w, i) => w > 0 && widths[i] === w)
      },
      'matching tile widths',
      6000,
    )
    if (filters) {
      await checkPosts(true)
      if (duplicates) await checkPosts(true, true)
      const edit = (patch) =>
        shell.evaluate(
          'window.deck.change(' +
            JSON.stringify(state.decks[0].id) +
            ',' +
            JSON.stringify({ type: 'edit-column', id: columns[1].id, patch }) +
            ')',
        )
      await edit({ images: { blur: false, shrink: false }, wordIds: [], showReposts: true })
      await checkPosts(false)
      await edit(custom)
      await checkPosts(true)
      const rule = (languages = [], regions = [], showRegion = false) =>
        edit({ filter: { languages, regions, showRegion } })
      const sample = `cols().slice(1,3).map(c=>[...c.querySelectorAll('[data-testid=tweetText]')].find(t=>t.textContent==='これは日本語です')?.closest('article'))`
      const hidden = sample + '.map(a=>a&&!a.getClientRects().length)'
      const checkHidden = (expected) =>
        until(
          async () => JSON.stringify(await page.evaluate(hidden)) === JSON.stringify(expected),
          'filter ' + expected,
        )
      await rule(['en'])
      await checkHidden([true, duplicates])
      await rule(['ja'], ['JP'], true)
      await until(
        () =>
          page.evaluate(
            sample +
              `.every((a,i)=>a&&a.getClientRects().length&&(i&&${!duplicates}?!a.querySelector('[data-deck-region]'):['日本','Japan'].includes(a.querySelector('[data-deck-region]')?.dataset.deckRegion)))`,
          ),
        'Japan badge',
        10000,
      )
      assert(server.requests().some((r) => r.type === 'document' && r.url.endsWith('/about')))
      await rule(['ja'], ['US'])
      await checkHidden([true, duplicates])
      await rule()
      await checkHidden([false, false])
      // Add the DOM markers X uses for reposts and ads, then recycle the same cells.
      for (const [id, expected] of [
        ['socialContext', [true, duplicates]],
        ['adIndicator', [true, true]],
      ]) {
        await page.evaluate(
          sample +
            `.forEach(a=>{const e=document.createElement('span');e.dataset.testid='${id}';e.className='marker';e.textContent='User reposted';a.prepend(e)})`,
        )
        await checkHidden(expected)
        await page.evaluate("document.querySelectorAll('article .marker').forEach(e=>e.remove())")
        await checkHidden([false, false])
      }
      console.log('language, country, repost, ad and cell reuse OK')
    }
    if (process.argv.includes('--capture')) {
      const shot = await page.send('Page.captureScreenshot', { format: 'png' })
      await writeFile('.test-spa/shared-page.png', Buffer.from(shot.data, 'base64'))
    }
    const sequence = duplicates
      ? ['HomeTimeline', 'ListLatestTweetsTimeline', 'ListByRestId']
      : mixed
        ? [
            'HomeTimeline',
            'ListLatestTweetsTimeline',
            'ListByRestId',
            'SearchTimeline',
            'SearchTimeline',
            'NotificationsTimeline',
            'NotificationsTimeline',
            'Bookmarks',
          ]
        : ['HomeTimeline', 'ListLatestTweetsTimeline', 'ListByRestId', 'ListLatestTweetsTimeline', 'ListByRestId']
    if (stacked)
      assert(
        await page.evaluate(
          'cols()[2].getBoundingClientRect().top>cols()[1].getBoundingClientRect().top&&cols()[1].clientHeight<cols()[2].clientHeight',
        ),
      )
    if (following) {
      sequence.splice(1, 0, 'HomeLatestTimeline')
      assert(await page.evaluate('chromeReady() && /following/.test(rows[0].id)'))
    }
    assert.deepEqual(network.slice(0, sequence.length), sequence)
    if (duplicates) {
      console.log(
        'initial',
        network,
        server
          .requests()
          .filter((r) => r.operation === 'ListLatestTweetsTimeline')
          .map((r) => [r.variables?.cursor, r.at, r.polling]),
      )
      const pages = server
        .requests()
        .filter((r) => r.operation === 'ListLatestTweetsTimeline')
        .map((r) => r.variables?.cursor)
      assert.equal(pages[0], undefined)
      assert(pages.slice(1).every((c) => c?.startsWith('bottom:')))
      assert.equal(new Set(pages).size, pages.length)
      assert.equal(network.length, sequence.length + pages.length - 1)
      const setIntervalForList = async (i, seconds) => {
        await shell.evaluate(
          'window.deck.change(' +
            JSON.stringify(state.decks[0].id) +
            ',' +
            JSON.stringify({ type: 'edit-column', id: columns[i].id, patch: { refreshSeconds: seconds } }) +
            ')',
        )
        await wait(450)
        assert.deepEqual(await intervals(), [seconds, seconds])
      }
      const intervals = () =>
        shell.evaluate(
          '(async()=> (await window.deck.boot()).state.decks[0].columns.slice(1,3).map(c=>c.refreshSeconds))()',
        )
      assert.deepEqual(await intervals(), [8, 8])
      await setIntervalForList(2, 5)
      const autoStart = network.length
      await until(() => network.length > autoStart, 'duplicate timer', 12000)
      await wait(2500)
      console.log('automatic', network.slice(autoStart))
      assert.deepEqual(network.slice(autoStart), ['ListLatestTweetsTimeline'])
      await setIntervalForList(1, 0)
      const start = network.length
      await page.evaluate(
        'Promise.all([__mixed.refresh(1),__mixed.refresh(2),__mixed.refresh(0),__mixed.refresh(3)])',
      )
      console.log('paired refresh', network.slice(start))
      assert.deepEqual(network.slice(start), [
        'ListLatestTweetsTimeline',
        following ? 'HomeLatestTimeline' : 'HomeTimeline',
      ])
      await page.evaluate('cols()[0].scrollTop=890;cols()[1].scrollTop=1350')
      await wait(800)
      const scrolled = await page.evaluate('cols().map(c=>c.scrollTop)')
      console.log('independent', scrolled)
      assert(scrolled[0] > 500 && scrolled[1] > 500 && scrolled[2] === 0 && scrolled[3] === 0)
      const marks = await page.evaluate('__mixed.snapshot().slice(0,2).map(p=>p.items[0])')
      const refreshStart = network.length
      await page.evaluate('Promise.all([__mixed.refresh(2),__mixed.refresh(3)])')
      const movement = await page.evaluate(
        `cols().slice(0,2).map((c,i)=>{const item=${JSON.stringify(marks)}[i];return __mixed.find(c,item.key)?.getBoundingClientRect().top-item.top})`,
      )
      console.log('sibling refresh', movement, network.slice(refreshStart))
      assert.deepEqual(network.slice(refreshStart), [
        'ListLatestTweetsTimeline',
        following ? 'HomeLatestTimeline' : 'HomeTimeline',
      ])
      assert(movement.every((d) => Number.isFinite(d) && Math.abs(d) <= 1))
      if (process.argv.includes('--deep')) {
        await page.evaluate('__mixed.select(0)')
        const start = server.requests().length
        const offset = network.length
        for (let step = 0; step < 5; step++) {
          await scrollOnePage('ListLatestTweetsTimeline')
          assert.equal(await page.evaluate('cols()[2].scrollTop'), 0)
        }
        await page.evaluate('cols()[1].scrollTop-=600')
        await wait(800)
        const cursors = server
          .requests()
          .slice(start)
          .filter((r) => r.operation === 'ListLatestTweetsTimeline')
          .map((r) => r.variables?.cursor)
        const positions = await page.evaluate('cols().map(c=>c.scrollTop)')
        assert.equal(await page.evaluate('location.pathname'), '/i/lists/1000')
        console.log('deep', positions, cursors, network.slice(offset))
        assert(positions[1] > 10000 && positions[2] === 0)
        assert(
          cursors.length === 5 &&
            cursors.every((c) => c?.startsWith('bottom:')) &&
            new Set(cursors).size === cursors.length,
        )
        assert.deepEqual(
          network.slice(offset),
          cursors.map(() => 'ListLatestTweetsTimeline'),
        )
        const mark = await page.evaluate('__mixed.snapshot()[1].items[0]')
        // The sibling at the top is the only one eligible for automatic
        // refresh. Hovering over it intentionally suspends that refresh.
        if (await page.evaluate('cols()[2].matches(":hover")')) {
          await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 })
          await until(() => page.evaluate('!cols()[2].matches(":hover")'), 'pointer outside sibling')
        }
        const auto = network.length
        await setIntervalForList(2, 5)
        await until(() => network.length > auto, 'deep auto refresh', 12000)
        await wait(2600)
        const shift = await page.evaluate(
          '(()=>{const a=' +
            JSON.stringify(mark) +
            ';return [__mixed.find(cols()[1],a.key)?.getBoundingClientRect().top-a.top,cols()[2].scrollTop]})()',
        )
        console.log('deep auto shift', shift, network.slice(auto))
        assert.deepEqual(network.slice(auto), ['ListLatestTweetsTimeline'])
        assert(shift.every((d) => Number.isFinite(d) && Math.abs(d) <= 1))
        await setIntervalForList(2, 0)
      }
      await page.evaluate('cols().forEach(c=>c.scrollTop=0)')
      await wait(500)
    } else if (!mixed) {
      await until(
        () => network.filter((x) => x === 'ListLatestTweetsTimeline').length >= 3,
        'automatic update',
        16000,
      )
      assert.equal(
        await page.evaluate('__mixed.log.some(x=>x.auto&&x.i===1)||location.pathname==="/i/lists/1000"'),
        true,
      )
      await shell.evaluate('window.deck.command("' + columns[2].id + '","reload")')
      await until(() => network.filter((x) => x === 'ListLatestTweetsTimeline').length >= 4, 'manual refresh')
    }
    if (mixed) {
      await page.evaluate('__mixed.change(4,"space news","top")')
      await wait(1600)
      assert.equal(await page.evaluate('__mixed.detail()[4]'), 'gql-search-space news-top')
    }
    await shell.evaluate('window.deck.command("' + columns[0].id + '","bottom")')
    await until(() => page.evaluate('cols()[0].scrollTop>50'), 'scroll command')
    await shell.evaluate('window.deck.command("' + columns[0].id + '","top")')
    await until(() => page.evaluate('cols()[0].scrollTop===0'), 'scroll to top')
    await page.evaluate('cols().forEach((c,i)=>c.scrollTop=800+i*125)')
    await wait(1600)
    const anchors = await until(
      async () => {
        const items = await page.evaluate(
          'cols().map(c=>__mixed.measure(c).find(x=>x.bottom>c.getBoundingClientRect().top+c.clientHeight/2))',
        )
        return items.every(Boolean) && items
      },
      'visible anchors',
      10000,
    )
    await wait(300)
    const restartAt = network.length
    void page.send('Page.crash').catch(() => {})
    await wait(1700)
    page = await until(shared, 'restart', 30000, 300)
    await until(() => page.evaluate('window.columnRecovery'), 'restore')
    if (following)
      await until(() => page.evaluate('chromeReady() && /following/.test(rows[0].id)'), 'following restored')
    if (mixed) assert.equal(await page.evaluate('__mixed.detail()[4]'), 'gql-search-space news-top')
    // X remembers the selected tab in this profile. A restart goes directly to Following.
    const restartSequence = following ? sequence.slice(1) : sequence
    assert.deepEqual(network.slice(restartAt, restartAt + restartSequence.length), restartSequence)
    const delta = await page.evaluate(
      'cols().map((c,i)=>{const a=' +
        JSON.stringify(anchors) +
        '[i];return __mixed.find(c,a.key)?.getBoundingClientRect().top-a.top})',
    )
    console.log('deltas', delta)
    assert(delta.every((d) => Number.isFinite(d) && Math.abs(d) <= 1))
    if (filters) {
      await page.evaluate('cols().forEach(c=>c.scrollTop=0)')
      await checkPosts(true)
    }
    void page.send('Page.crash').catch(() => {})
    await until(async () => (await pages()).length > 1, 'fallback')
    await until(individual, 'individual pages after second failure')
    if (mixed)
      await until(
        async () => (await pages()).some((t) => new URL(t.url).searchParams.get('q') === 'space news'),
        'fallback search',
      )
    console.log(
      'fallback',
      (await pages()).map((t) => t.url),
      'concurrent timelines',
      peak,
    )
    assert.equal(peak, 1)
    const toggle = async (value) => {
      await shell.evaluate(
        '(async()=>{const {state}=await window.deck.boot();return window.deck.change(state.active,{type:"preferences",patch:{sharedSpa:' +
          value +
          '}})})()',
      )
      await until(async () => (await enabled()) === value, 'setting')
    }
    await toggle(false)
    await toggle(true)
    page = await until(shared, 're-enable sharing', 38000)
    if (filters) {
      await checkPosts(true)
      const { x, y, query } = await until(
        () =>
          page.evaluate(`(()=>{
        if(!document.documentElement.style.getPropertyValue('--deck-width'))return null
        const button=[...cols()[1].querySelectorAll('.deck-prior')].find(b=>{
          const r=b.getBoundingClientRect()
          return r.height&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
        })
        if(!button)return null
        const r=button.getBoundingClientRect()
        const a=button.previousElementSibling
        return {x:r.left+r.width/2,y:r.top+r.height/2,query:'from:'+a.pathname.split('/')[1]+' include:nativeretweets until_time:'+Math.floor(Date.parse(a.querySelector('time').dateTime)/1000)}
      })()`),
        'visible prior button',
        6000,
      )
      for (const type of ['mousePressed', 'mouseReleased'])
        await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
      await until(
        async () =>
          (await targets(port)).some(
            (t) => t.url.startsWith('https://x.com/search?') && new URL(t.url).searchParams.get('q') === query,
          ),
        'prior author and time',
      )
      console.log('prior search OK', query)
    } else {
      await toggle(false)
      await until(async () => (await pages()).length > 1, 'disable sharing')
    }
    console.log('mode switching OK')
  }
} catch (e) {
  console.log(
    child.output().slice(-1500),
    (await pages()).map((t) => t.url),
  )
  console.log(
    server
      .requests()
      .filter((x) => x.type === 'document' || /Timeline|Bookmarks/.test(x.operation))
      .map((x) => x.url || x.operation),
  )
  throw e
} finally {
  page?.close()
  shell?.close()
  await stop(child)
  server.close()
}
