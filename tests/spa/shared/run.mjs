import { snapshot } from '../processes.mjs'
import { startServer } from '../server.mjs'
import { readSnapshot } from '../snapshot.mjs'
import { Backend } from '../responses.mjs'
import electron from 'electron'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { resolve } from 'node:path'
import fs from 'node:fs'
const output = resolve(import.meta.dirname, '../../../.test-spa/shared')
fs.mkdirSync(output, { recursive: true })
process.chdir(output)
const mode = process.argv[2] || 'native'
if (
  ![
    'native',
    'partial',
    'clear',
    'deep',
    'clear-arrival',
    'deep-clear-arrival',
    'blend-deep',
    'blend-deep-clear-arrival',
  ].includes(mode)
)
  throw Error('Unknown scenario ' + mode)
const tops = {},
  counts = { All: 3, Mentions: 1 }
const events = []
const graphql = Backend.prototype.graphql
let unread = 3,
  advance = 0
const source = Backend.prototype.source
Backend.prototype.source = function (name, pace) {
  return source.call(this, name, name === 'bookmarks' ? 60000 : name === 'notifications/All' ? 30000 : pace)
}
Backend.prototype.graphql = function (op, v, now) {
  const vars = op === 'SearchTimeline' ? { ...v, rawQuery: v.product + '/' + v.rawQuery } : v
  const res = graphql.call(this, op, vars, this.start + advance)
  if (op === 'NotificationsTimeline') {
    const type = v.timeline_type
    const data = res.viewer_v2.user_results.result.notification_timeline
    // Both views share the same mention rows. Space them between likes in All.
    const all = data.timeline.instructions[0].entries
    const isBottom = v.cursor?.startsWith('bottom')
    const source = this.source('mentions', 60000)
    // Derive the mention page from the actual All page, including its bottom
    // cursor. The two types have different page sizes and item intervals.
    const first = all.find((x) => !x.content.cursorType)
    const index = first ? this.source('notifications/All', 30000).indexOf(first.entryId.slice(13)) : 0
    const options =
      type === 'Mentions' ? v : { count: 20, cursor: 'bottom:' + source.at(Math.ceil(index / 2) + 1).id }
    const mentions = this.page(source, options, this.start + advance)
    const tweets = mentions.instructions[0].entries.filter((x) => !x.content.cursorType)
    for (const tweet of tweets) {
      const user = tweet.content.itemContent.tweet_results.result.legacy
      if (user && !user.full_text.startsWith('@bench ')) {
        user.full_text = '@bench ' + user.full_text
        user.entities.user_mentions = [
          { id_str: '1000000', screen_name: 'bench', name: 'Bench', indices: [0, 6] },
        ]
      }
    }
    if (type === 'Mentions') data.timeline = mentions
    else {
      for (const row of all)
        if (row.entryId.startsWith('notification-')) row.sortIndex = row.entryId.slice(13)
      for (let j = 1; j < all.length && !all[j].content.cursorType && tweets[(j - 1) / 2]; j += 2)
        all[j] = { ...tweets[(j - 1) / 2], sortIndex: all[j].sortIndex }
    }
    const entries = data.timeline.instructions[0].entries
    const items = entries.filter((x) => !x.content.cursorType)
    const cursor = entries.find((x) => x.content.cursorType === 'Top')?.content.value
    if (cursor && !isBottom) tops[type] = cursor
    if (items.length && counts[type] && !v.cursor?.startsWith('bottom')) {
      data.timeline.instructions.push({
        type: 'TimelineMarkEntriesUnreadGreaterThanSortIndex',
        sort_index: String(BigInt(items[Math.min(counts[type], items.length) - 1].sortIndex) - 1n),
      })
    }
    events.push([Date.now(), 'top', type, cursor, items[0]?.entryId])
  }
  if (op === 'ViewerBadgeCounts') res.viewer_v2.user_results.result.badge_counts.ntab_unread_count = unread
  events.push([
    Date.now(),
    'api',
    op,
    v?.cursor?.split(':')[0],
    v?.rawQuery ?? v?.timeline_type ?? v?.listId,
    unread,
    v?.product,
  ])
  return res
}
const server = await startServer(await readSnapshot(), {
  delay: 40,
  handleRest(url, method, body) {
    if (!url.pathname.endsWith('/last_seen_cursor.json') || method !== 'POST') return
    const cursor = new URLSearchParams(body).get('cursor')

    const type = url.pathname.includes('/mentions/') ? 'Mentions' : 'All'
    events.push([Date.now(), 'seen', cursor, tops[type], unread, type, url.pathname])
    if (cursor === tops[type]) {
      if (type === 'All') counts.Mentions = 0
      else counts.All = Math.max(0, counts.All - counts.Mentions)
      counts[type] = 0
      unread = counts.All
    }
    return { status: 'OK' }
  },
})
const child = spawn(
  electron,
  [
    '--host-resolver-rules=MAP * 127.0.0.1:' + server.port + ', EXCLUDE 127.0.0.1',
    '--ignore-certificate-errors-spki-list=' + server.spki,
    '--disable-quic',
    '--no-proxy-server',
    resolve(import.meta.dirname, 'electron.cjs'),
    mode,
  ],
  { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true },
)
child.on('message', (e) => {
  events.push(e)
  if (e[1] === 'advance') {
    advance += e[2]
    unread = e[3]
    counts.All = unread
    counts.Mentions = e[4] ?? 1
    child.send('advanced')
  }
})
const samples = []
const timer = setInterval(() => {
  try {
    const values = [...snapshot(child.pid).values()]
    if (values.length)
      samples.push([Date.now(), Math.round(values.reduce((a, r) => a + r.workingSet, 0) / 1048576)])
  } catch {}
}, 100)
const [exit] = await once(child, 'exit')
clearInterval(timer)
fs.writeFileSync('mixed-' + mode + '.json', JSON.stringify({ exit, events, samples }, null, 2))
server.close()
process.exitCode = exit ?? 1
