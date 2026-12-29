import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const local = process.env.LOCALAPPDATA || homedir()
const standard = join(local, 'TimelineDeck', 'spa-watch')
// Windows redirects LocalAppData writes from packaged Codex, but not from Task Scheduler.
const packaged = join(
  local,
  'Packages',
  'OpenAI.Codex_2p2nqsd0c76g0',
  'LocalCache',
  'Local',
  'TimelineDeck',
  'spa-watch',
)
const directory =
  !existsSync(join(standard, 'manual-linked')) && existsSync(join(packaged, 'manual-linked')) ? packaged : standard
const linked = join(directory, 'manual-linked')
const routes = [
  ['/home', ['HomeTimeline', 'HomeLatestTimeline']],
  ['/i/lists/', ['ListLatestTweetsTimeline', 'ListRankedTweetsTimeline']],
  ['/search?q=TimelineDeck&f=live', ['SearchTimeline']],
  ['/notifications', ['NotificationsTimeline']],
  ['/i/bookmarks', ['Bookmarks']],
]

// Runs entirely inside each target page. Only the first successful initial read counts.
export function observe(allowed) {
  if (location.origin !== 'https://x.com' || window !== window.top) return
  const variableKeys = new Set([
    'count',
    'listId',
    'rawQuery',
    'querySource',
    'product',
    'timeline_type',
    'cursor',
    'includePromotedContent',
    'withClientEventToken',
    'withBirdwatchNotes',
    'withVoice',
    'withCommunity',
    'withV2Timeline',
    'withQuickPromoteEligibilityTweetFields',
    'withSafetyModeUserFields',
    'withDownvotePerspective',
    'withReactionsMetadata',
    'withReactionsPerspective',
    'withSuperFollowsUserFields',
    'withSuperFollowsTweetFields',
    'latestControlAvailable',
    'requestContext',
    'seenTweetIds',
    'rankingMode',
    'referrer',
  ])
  const fields = new Set([
    'data',
    'home',
    'home_timeline_urt',
    'list',
    'tweets_timeline',
    'search_by_raw_query',
    'search_timeline',
    'bookmark_timeline_v2',
    'viewer_v2',
    'user_results',
    'result',
    'notification_timeline',
    'timeline',
    'instructions',
    'entries',
    'entry',
    'entryId',
    'sortIndex',
    'content',
    'entryType',
    'cursorType',
    'cursor',
    'value',
    'type',
    'itemContent',
    'itemType',
    'tweet_results',
    'rest_id',
    'legacy',
    'full_text',
    'notification',
    'message',
    'text',
  ])
  const shape = (object, variables = false) => {
    const result = {}
    function visit(item, path) {
      if (item == null) return
      const type = Array.isArray(item) ? 'array' : typeof item
      if (path && result[path] && result[path] !== type) result[path] = 'mixed'
      else if (path) result[path] = type
      if (type === 'array' && !variables) {
        for (const child of item) visit(child, path + '[]')
      } else if (type === 'object' && (!variables || !path)) {
        for (const [key, child] of Object.entries(item)) {
          if ((variables ? variableKeys : fields).has(key)) visit(child, path ? path + '.' + key : key)
        }
      }
    }
    visit(object, '')
    return result
  }
  const state = {}
  window.__spaRead = () => state
  function request(input, body) {
    const url = new URL(input, location.href)
    const match = /^\/i\/api\/graphql\/[\w-]+\/(\w+)$/.exec(url.pathname)
    if (url.origin !== location.origin || !match || !allowed.includes(match[1])) return
    return (status, json) => {
      if (status === 401 || status === 403) state.auth = true
      if (state.operation || status !== 200) return
      try {
        const variables = body ? JSON.parse(body).variables : JSON.parse(url.searchParams.get('variables'))
        if (!variables || variables.cursor || Array.isArray(variables) || typeof variables !== 'object') return
        const payload = json()
        if (payload?.errors?.length) {
          if (payload.errors.some(({ code }) => [32, 64, 89, 326, 353].includes(code))) state.auth = true
          return
        }
        if (!payload?.data || typeof payload.data !== 'object') return
        state.operation = { variables: shape(variables, true), response: shape({ data: payload.data }) }
        state.name = match[1]
      } catch {
        state.invalid = true
      }
    }
  }

  const { open, send } = XMLHttpRequest.prototype
  const requests = new WeakMap()
  XMLHttpRequest.prototype.open = function (method, url, ...args) {
    requests.set(this, url)
    return open.call(this, method, url, ...args)
  }
  XMLHttpRequest.prototype.send = function (body) {
    const record = request(requests.get(this), body)
    if (record)
      this.addEventListener(
        'load',
        () =>
          record(this.status, () =>
            this.responseType === 'json' ? this.response : JSON.parse(this.responseText),
          ),
        { once: true },
      )
    return send.call(this, body)
  }
  const original = window.fetch
  window.fetch = async (input, init) => {
    const record = request(input.url ?? input, init?.body)
    const response = await original(input, init)
    if (record) {
      response
        .clone()
        .text()
        .then(
          (text) => record(response.status, () => JSON.parse(text)),
          () => {
            state.invalid = true
          },
        )
    }
    return response
  }
}

function requireLogin() {
  throw Object.assign(Error('reauthentication-required'), { code: 'AUTH_REQUIRED' })
}

async function run(login, link = false, progress = {}) {
  progress.stage = 'profile'
  const listFile = join(directory, 'list-id')
  const list =
    process.env.SPA_WATCH_LIST_ID ?? (!login && existsSync(listFile) && (await readFile(listFile, 'utf8')).trim())
  if (!login && list && !/^\d{1,20}$/.test(list)) throw Error('Invalid list')
  const source = await readFile(new URL('./capture-shell.js', import.meta.url), 'utf8')
  const profile = join(directory, link || existsSync(linked) ? 'chrome-manual' : 'chrome')
  progress.stage = 'launch'
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: !login || link,
    locale: 'ja-JP',
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'block',
    acceptDownloads: false,
  })
  try {
    const observation = { operations: {}, dom: {}, missing: [] }
    let shell
    for (const [path, allowed] of routes) {
      progress.stage = allowed[0] + '-navigation'
      const isList = path === '/i/lists/'
      if (isList && !list) {
        observation.missing.push(allowed[0])
        continue
      }
      const page = await context.newPage()
      if (!login) await page.addInitScript(observe, allowed)
      const url = new URL(isList ? path + list : path, 'https://x.com')
      const response = await page.goto(url.href, { waitUntil: 'domcontentloaded' })
      if (login) {
        if (!link) await page.getByTestId('SideNav_AccountSwitcher_Button').waitFor({ timeout: 600_000 })
      } else {
        if ([401, 403].includes(response?.status())) requireLogin()
        if (!response?.ok())
          throw Object.assign(Error('Navigation failed'), { code: 'HTTP_' + response?.status() })
        await page
          .waitForFunction(
            () => {
              const read = window.__spaRead?.()
              const item = read?.name === 'NotificationsTimeline' ? 'notification' : 'tweet'
              return (
                read?.auth ||
                read?.invalid ||
                (read?.name &&
                  document.querySelector('[data-testid="primaryColumn"] [data-testid="' + item + '"]'))
              )
            },
            null,
            { timeout: 15_000 },
          )
          .catch((error) => {
            if (error.name !== 'TimeoutError') throw error
          })
      }
      const current = new URL(page.url())
      progress.stage = allowed[0] + '-state'
      if (current.origin !== url.origin) requireLogin()
      if (current.pathname !== url.pathname) {
        if (path !== '/i/bookmarks' || current.pathname !== '/i/history') requireLogin()
        if ((await page.evaluate(() => window.__spaRead?.()?.name)) !== 'Bookmarks')
          throw Error('Missing bookmark response')
      }
      const mode = login ? 'login' : shell ? 'check' : 'capture'
      const result = await page.evaluate(
        '(async (spaCaptureMode) => {\n' +
          source +
          '\nreturn captureShell(spaCaptureMode)\n})(' +
          JSON.stringify(mode) +
          ')',
      )
      if (result.auth) requireLogin()
      if (login) return
      if (!shell) shell = result.shell
      const read = await page.evaluate(() => {
        const ids = [
          'primaryColumn',
          'cellInnerDiv',
          window.__spaRead().name === 'NotificationsTimeline' ? 'notification' : 'tweet',
        ]
        const dom = ids.filter((id) => document.querySelector('[data-testid="' + id + '"]'))
        return { ...window.__spaRead(), dom }
      })
      if (read.auth) requireLogin()
      if (read.invalid) throw Error('Invalid observation')
      if (!allowed.includes(read.name)) observation.missing.push(allowed[0])
      else {
        observation.operations[read.name] = read.operation
        observation.dom[read.name] = read.dom
      }
      await page.close()
    }
    return { shell, observation }
  } finally {
    await context.close()
  }
}

export async function capture() {
  const progress = {}
  try {
    return await run(false, false, progress)
  } catch (error) {
    if (error.code === 'AUTH_REQUIRED') throw error
    const detail =
      error.message.match(/net::(ERR_[A-Z_]+)/)?.[1] ?? (/^HTTP_\d{3}$/.test(error.code) ? error.code : error.name)
    throw Object.assign(Error('SPA capture failed'), { code: progress.stage + ':' + detail })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3 || !['--login', '--link'].includes(process.argv[2])) {
    console.error('Usage: node tests/spa/capture.mjs --login | --link')
    process.exitCode = 1
  } else {
    const link = process.argv[2] === '--link'
    if (!link) console.log('Sign in to X in the dedicated Chrome window.')
    try {
      await run(true, link)
      if (link) await writeFile(linked, 'chrome-manual')
      console.log('Account linked.')
    } catch {
      console.error('Sign-in failed.')
      process.exitCode = 1
    }
  }
}
