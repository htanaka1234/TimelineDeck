import { isDeepStrictEqual } from 'node:util'
import { chromium } from 'playwright-core'
import { browserSwitches } from './apps.mjs'
import { buildState, presets } from './scenarios.mjs'

export async function checkBrowser(snapshot, contract, tiles, omit, markers = {}) {
  const { VerificationBackend, scenarios } = await import('./verify.mjs')
  const { startServer } = await import('./server.mjs')
  const server = await startServer(snapshot, { contract, backend: new VerificationBackend(omit) })
  let browser
  try {
    const args = browserSwitches(server, 0)
      .filter((arg) => !arg.startsWith('--remote-debugging-port'))
      .map((arg) => arg.replaceAll('"', ''))
    browser = await chromium.launch({ channel: 'chrome', args })
    for (const tile of new Set(tiles)) {
      const { preset, operations } = scenarios[tile]
      const state = buildState({ ...presets.empty, [preset]: 1 })
      const page = await browser.newPage({ locale: 'ja-JP', serviceWorkers: 'block' })
      const url = state.decks[0].columns[0].url
      const offset = server.requests().length
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      const marker = 'DeckCheck[' + tile + '/0]'
      const shown = await page
        .getByText(marker, { exact: false })
        .first()
        .waitFor({ state: 'visible', timeout: 15000 })
        .then(
          () => true,
          () => false,
        )
      if (
        !shown ||
        !server
          .requests()
          .slice(offset)
          .some((row) => row.type === 'graphql' && operations.includes(row.operation))
      )
        return false
      markers[tile] = await page
        .getByText(marker, { exact: false })
        .first()
        .evaluate((node) => {
          const ids = []
          for (let el = node; el; el = el.parentElement) {
            const id = el.getAttribute('data-testid')
            if (id && /^[a-zA-Z][a-zA-Z_]{0,48}$/.test(id)) ids.push(id)
          }
          return ids
        })
      await page.close()
    }
    return true
  } finally {
    await browser?.close()
    server.close()
  }
}

const feeds = {
  HomeTimeline: 'home.home_timeline_urt',
  HomeLatestTimeline: 'home.home_timeline_urt',
  ListLatestTweetsTimeline: 'list.tweets_timeline.timeline',
  ListRankedTweetsTimeline: 'list.tweets_timeline.timeline',
  SearchTimeline: 'search_by_raw_query.search_timeline.timeline',
  Bookmarks: 'bookmark_timeline_v2.timeline',
  NotificationsTimeline: 'viewer_v2.user_results.result.notification_timeline.timeline',
}
const safePath = (path) =>
  path.split('.').every((key) => /^[a-zA-Z_]\w*$/.test(key) && !Object.hasOwn(Object.prototype, key))
const suffix = '.instructions[].entries[].content.'

export function contractFor(operations) {
  const rules = {}
  for (const [operation, { response }] of Object.entries(operations)) {
    if (!Object.hasOwn(feeds, operation)) return
    const instructions = Object.keys(response).filter(
      (key) => key.startsWith('data.') && key.endsWith('.instructions') && response[key] === 'array',
    )
    if (instructions.length !== 1) return
    const path = instructions[0].slice(5, -'.instructions'.length)
    if (!safePath(path)) return
    const prefix = 'data.' + path + suffix
    const cursors = Object.keys(response).filter((key) => key.startsWith(prefix) && key.endsWith('.cursorType'))
    if (cursors.length !== 1 || response[cursors[0]] !== 'string') return
    const cursor = cursors[0].slice(prefix.length, -'cursorType'.length)
    if (cursor && !safePath(cursor.slice(0, -1))) return
    if (response[prefix + cursor + 'value'] !== 'string') return
    if (path !== feeds[operation] || cursor) rules[operation] = { path, cursor: cursor.slice(0, -1) }
  }
  return rules
}

export function assess(previous, next) {
  if (Object.keys(next).length !== Object.keys(previous).length) return { status: 'unknown-contract' }
  const contract = contractFor(next)
  if (!contract) return { status: 'unknown-contract' }
  for (const [name, shape] of Object.entries(next)) {
    const prior = previous[name] ?? Object.entries(previous).find(([key]) => feeds[key] === feeds[name])?.[1]
    if (!prior || !isDeepStrictEqual(prior.variables, shape.variables)) return { status: 'unknown-contract' }
    const normalize = (response) => {
      const rules = contractFor({ [name]: { response } })
      if (!rules) return
      const { path, cursor } = rules[name] ?? { path: feeds[name], cursor: '' }
      const prefix = 'data.' + path + '.instructions'
      return Object.fromEntries(
        Object.entries(response)
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, value]) => {
            let field = key.slice(prefix.length)
            if (cursor) {
              const parent = '[].entries[].content.' + cursor
              if (field === parent) return null
              if (field === parent + '.value' || field === parent + '.cursorType')
                field = field.replace(parent, '[].entries[].content')
            }
            return [field, value]
          })
          .filter(Boolean),
      )
    }
    if (!isDeepStrictEqual(normalize(prior.response), normalize(shape.response)))
      return { status: 'unknown-contract' }
  }
  return { contract }
}

function wrap(path, value) {
  if (!safePath(path)) throw Error('Invalid timeline path')
  return path.split('.').reduceRight((child, key) => ({ [key]: child }), value)
}

export function adaptTimeline(data, operation, contract) {
  if (!data || !Object.hasOwn(contract, operation)) return data
  if (!Object.hasOwn(feeds, operation)) throw Error('Unsupported operation')
  const { path, cursor } = contract[operation]
  const timeline = feeds[operation].split('.').reduce((obj, key) => obj[key], data)
  if (cursor)
    for (const instruction of timeline.instructions)
      for (const { content } of instruction.entries) {
        if (!content.cursorType) continue
        const { cursorType, value } = content
        delete content.cursorType
        delete content.value
        Object.assign(content, wrap(cursor, { cursorType, value }))
      }
  return path === feeds[operation] ? data : wrap(path, timeline)
}
