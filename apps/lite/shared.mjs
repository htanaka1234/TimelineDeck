import { discover, align } from 'shared-timelines'
import positions from '../electron/shared/position.cjs'
import { keyAction, browserCommand } from '@timelinedeck/core/shortcuts'
import { sharedPosts, sharedCommand } from '@timelinedeck/guest/shared-posts'
import { connectGuest } from '@timelinedeck/core/wire-guest'
import { traffic } from './timeline-traffic.mjs'
import { port } from './port.mjs'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function until(test) {
  for (let i = 0; i < 400; i++) {
    if (test()) return
    await delay(30)
  }
  throw Error('Shared page timed out: ' + String(test))
}

function start() {
  let config,
    updating,
    lost = 0,
    ready = false,
    visible = true,
    saved = {},
    last = '',
    running = false,
    posts
  const wire = traffic(() => ({
    tiles: config?.tiles,
    active: ready && visible && !running && !config?.busy && !document.hidden,
  }))
  const message = (type, data) => JSON.stringify({ v: 1, kind: 'shared', type, data })
  const report = (type, data) => port.send(message(type, data))
  let viewer,
    quoting = false
  const signal = (i, type, value) => {
    if (type === 'expand') {
      viewer = value === '1' ? i : undefined
      quoting = false
    }
    report('signal', { i, type, value })
  }
  async function prepareQuote() {
    const i = viewer
    if (i === undefined || quoting || !ready || !visible || running || config.busy) return false
    quoting = true
    try {
      await wire.idle()
      return viewer === i && quoting && (await __mixed.select(i)) === paths[i] && viewer === i
    } catch {
      return false
    }
  }
  const fail = (e) => {
    ready = false
    const empty = window.__mixed?.empty
    if (empty) {
      // Only these tiles leave the shared page. The host reopens the others.
      const { tiles } = updating ?? config
      report(
        'empty',
        empty.map((i) => ({ key: tiles[i].key, path: tiles[i].path })),
      )
      return
    }
    console.error('Shared page failed', e)
    report('failed', String(e))
  }
  const options = (tiles) =>
    tiles.map(({ display: d, path }) => ({
      following: path === '/home' && d.homeTab === 'following',
      composer: path === '/home' && !!d.composer,
      sidebar: !!d.sidebar,
    }))
  const due = new Map()
  const signature = (t) => t.key + ' ' + t.path + ' ' + (t.display.homeTab ?? '')
  function styles() {
    const { tiles, prefs, en } = config
    document.documentElement.style.zoom = (prefs.pageZoom ?? 100) / 100
    document.documentElement.style.setProperty('--deck-width', document.documentElement.clientWidth + 'px')
    posts.configure({
      en,
      prefs,
      columns: tiles.map((t) => ({ ...t.display, sidebar: false, composer: false, homeTab: undefined })),
      resize: tiles.map((t) => !!t.resizeLeft),
    })
  }
  let pending, topPaths
  function scheduleCheckpoint(event) {
    if (event && !event.target?.matches?.('[data-shared-tile] > .col')) return
    topPaths = undefined
    pending ??= setTimeout(checkpoint, 100)
  }
  function checkpoint() {
    clearTimeout(pending)
    pending = undefined
    topPaths = undefined
    if (!ready || running || !visible || viewer !== undefined) return
    const state = {}
    let atTop = true
    for (const [i, c] of cols().entries()) {
      const tile = config.tiles[i]
      // Each report replaces the snapshot. An absent tile restores at the
      // top of its configured route, including after a scroll back to zero.
      if (c.scrollTop === 0 && paths[i] === tile.path) continue
      const key = signature(tile)
      const pos = positions.capture(c, i)
      if (!pos || pos.scroll >= 2) atTop = false
      state[key] = { pos: pos ?? saved[key]?.pos, path: paths[i] }
    }
    if (atTop) topPaths = paths.slice()
    const next = message('positions', state)
    if (next !== last) {
      saved = state
      last = next
      port.send(next)
    }
  }
  async function restore(anchors) {
    const gaps = []
    for (const [i, pos] of anchors.entries()) {
      const key = pos?.items?.[0]?.key
      if (!key) continue
      let ids = __mixed.ids(i)
      for (let n = 0; !ids.includes(key); n++) {
        if (positions.passedListPost(paths[i], key, ids)) {
          anchors[i] = { scroll: 0, missing: 'time' }
          break
        }
        if (positions.closedGap(pos, ids)) {
          gaps.push(i)
          break
        }
        if (n >= Math.min(6, Math.ceil(pos.scroll / 2000))) break
        await wire.idle()
        await __mixed.more(i)
        const length = ids.length
        ids = __mixed.ids(i)
        if (ids.length <= length) break
      }
    }
    await wire.idle()
    for (const i of gaps)
      if (positions.closedGap(anchors[i], __mixed.ids(i))) anchors[i] = { scroll: 0, missing: 'neighbors' }
  }
  async function mountFeeds(data) {
    config = data
    const { tiles, primary } = data
    saved = data.saved ?? {}
    const anchors = tiles.map((t) => saved[signature(t)]?.pos ?? { scroll: 0 })
    Object.assign(window, {
      __componentCache: data.recipe,
      __deckEnglish: data.en,
      __deckPrimary: primary,
      __deckKeys: tiles.map((t) => t.key),
      __deckOptions: options(tiles),
      __deckPaths: tiles.map((t) =>
        t.path.startsWith('/search?') && saved[signature(t)]?.path?.startsWith('/search?')
          ? saved[signature(t)].path
          : t.path,
      ),
    })
    const empty = '[data-testid=emptyState],[data-testid=empty_state_header_text]'
    await until(() => document.querySelector('article time') || document.querySelector(empty))
    if (!document.querySelector('article time')) {
      window.__mixed = { empty: [primary] }
      throw Error('Empty timeline')
    }
    discover()
    const blanks = []
    const order = tiles.map((_, i) => i).sort((a, b) => tiles[a].rank - tiles[b].rank)
    if (paths.includes('/home')) {
      await wire.idle()
      await until(() => selectHome())
    }
    await until(() => captureChrome())
    // Bound overscan to one viewport even when the deck uses short stacks.
    const reduced = __mixed.reduceBuffer(1, 'compact')
    if (paths.some((p) => p.startsWith('/notifications'))) await __mixed.badges()
    await wire.idle()
    for (const i of order) {
      if (i !== primary) {
        if (__mixed.duplicate(i)) continue
        hist.push(paths[i])
        if (paths[i] === '/home') await until(() => selectHome(i))
      } else if (!__mixed.matches(i, location)) hist.push(paths[i])
      await until(() => (data.recipe && i !== primary && __mixed.rebind(i)) || capture(i) || vacant(i))
      if (!rows[i]) blanks.push(i)
      await wire.idle()
    }
    if (blanks.length) {
      __mixed.empty = blanks
      throw Error('Empty timeline')
    }
    const { host } = await connectGuest(port, { url: location.href, mainFrame: true })
    host.on('author-regions', (results) => posts?.regions(results))
    host.on('profile-preview', (handle, data) => posts?.preview.fill(handle, data))
    host.on('command', (action) => {
      if (action === 'menu-open' || action === 'menu-close') posts?.menu(action === 'menu-open')
    })
    posts = sharedPosts((authors) => report('authors', authors), signal, host.saveMedia, prepareQuote)
    // Keep each scrollport on its own compositor layer in WebView2. Without
    // this hint, moving one feed rebuilds paint layers for the entire deck.
    const layer = document.createElement('style')
    layer.textContent = '[data-shared-tile] > .col { will-change: transform }'
    document.head.append(layer)
    styles()
    // Start the virtual lists at the actual tile size. Mounting them at the
    // deck height first creates extra offscreen rows, especially in stacks.
    if (!reduced) __mixed.reduceBuffer(1, 'compact')
    const staged = anchors.some((pos) => pos.items?.length)
    mount(staged)
    deckSize(tiles.map((t) => t.geometry))
    await until(() => window.currentRoute === location.pathname && window.currentQuery === location.search)
    wire.mount()
    if (staged) {
      await restore(anchors)
      showRestoredRows()
    }
    return anchors
  }
  async function boot(data) {
    // Keep the temporary router pages measurable without painting a full
    // deck of posts that will immediately be replaced by the actual tiles.
    const curtain = document.createElement('style')
    curtain.textContent = 'html body:has(main article) { visibility: hidden !important }'
    const parent = document.head ?? document.documentElement
    parent?.append(curtain)
    const anchors = await mountFeeds(data).finally(() => curtain.remove())
    await until(() => cols().length === paths.length && cols().every((c) => c.querySelector('article')))
    if (data.saved) await align(anchors)
    if (data.saved) window.confirmReadingPosition?.()
    await until(() => chromeReady() && representatives())
    ready = true
    report('ready', data.saved ? undefined : __mixed.recipe())
    addEventListener('scroll', scheduleCheckpoint, true)
    addEventListener(
      'scrollend',
      (event) => {
        if (pending !== undefined && event.target?.matches?.('[data-shared-tile] > .col')) checkpoint()
      },
      true,
    )
    setInterval(() => {
      // At the top there is no reading anchor to remeasure. Searches can
      // change route without scrolling or replacing the deck layout.
      if (!topPaths || topPaths.length !== paths.length || paths.some((p, i) => p !== topPaths[i])) checkpoint()
    }, 1000)
    setInterval(tick, 1000)
  }
  async function update(next) {
    updating = next
    const old = config.tiles,
      tiles = next.tiles
    const from = tiles.map((t) => old.findIndex((o) => o.key === t.key && o.path === t.path))
    const geometry = tiles.map((t) => t.geometry)
    const chrome = options(tiles)
    const changed = old.length !== tiles.length || from.some((j, i) => j !== i)
    if (changed) {
      __mixed.restoreTiles = __mixed.preserve(from)
      await __mixed.reconcile({
        from,
        paths: tiles.map((t, i) => paths[from[i]] ?? t.path),
        keys: tiles.map((t) => t.key),
        options: from.map((j, i) => window.__deckOptions[j] ?? chrome[i]),
        geometry,
        primary: next.primary,
        saved: tiles.map(() => null),
      })
    } else await deckSize(geometry, true)
    config = next
    updating = undefined
    await __mixed.configure(chrome)
    styles()
    report('ready')
  }
  async function tick() {
    if (!ready || running || !visible || config.busy || document.hidden || viewer !== undefined) return
    try {
      if (__mixed.error) throw Error(__mixed.error)
      // Changing the search replaces a column over several frames.
      lost = healthy() ? 0 : lost + 1
      if (lost >= 5) throw Error('Lost timeline')
      if (lost) return
      if (document.querySelector('[role=dialog],.deck-compose:focus-within,#deck-media')) return
      const now = Date.now()
      const columns = cols()
      for (const [i, t] of config.tiles.entries()) {
        const interval = t.display.refreshSeconds * 1000,
          id = rows[i].id
        if (due.get(id)?.interval !== interval) due.set(id, { interval, at: now + interval })
        if (!interval || !t.visible || due.get(id).at > now) continue
        const c = columns[i]
        if (c.scrollTop > 1 || c.matches(':hover')) continue
        due.get(id).at = now + interval
        signal(i, 'refresh', '')
        break
      }
    } catch (e) {
      fail(e)
    }
  }
  let queue = Promise.resolve()
  port.subscribe((text) => {
    const msg = JSON.parse(text)
    if (msg.air !== 'shared') return
    const { action, data } = msg
    if (action === 'visible') {
      visible = data
      if (visible) scheduleCheckpoint()
      return
    }
    if (action === 'auto' && ready && !running && visible && !config.busy) {
      const i = config.tiles.findIndex((t) => t.key === data && t.visible)
      if (i >= 0 && cols()[i].scrollTop <= 1)
        __mixed.refresh(i, true, Date.now() - config.tiles[i].display.refreshSeconds * 1000).catch(fail)
      return
    }
    if (action === 'command' && ready) {
      const i = config.tiles.findIndex((t) => t.key === data.key)
      if (i < 0) return
      if (['reload', 'base'].includes(data.action)) __mixed.refresh(i).catch(fail)
      else {
        if (data.action === 'focus') current = i
        sharedCommand(posts, i, data.action)
      }
      return
    }
    if (action === 'layout')
      queue = queue
        .then(async () => {
          running = true
          try {
            if (!config) await boot(data)
            else await update(data)
          } finally {
            running = false
          }
          checkpoint()
        })
        .catch(fail)
  })
  let current = 0
  addEventListener(
    'keydown',
    (e) => {
      if (!ready || !e.isTrusted) return
      const editing =
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches('input,textarea,select'))
      const key = keyAction(e, editing, config.prefs.shortcuts)
      if (!key) {
        if (!editing && browserCommand(e)) e.preventDefault()
        return
      }
      if (key === 'escape' && posts.escape()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      if (document.querySelector('#deck-media') || (key === 'escape' && document.querySelector('[role=dialog]')))
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      signal(current, 'key', key)
    },
    true,
  )
  const index = (e) => Number(e.target.closest?.('[data-shared-tile]')?.dataset.sharedTile)
  addEventListener(
    'pointerdown',
    (e) => {
      if (e.isTrusted && Number.isInteger(index(e))) signal((current = index(e)), 'focus', '')
    },
    true,
  )
  addEventListener(
    'wheel',
    (e) => {
      const i = index(e)
      if (!ready || !Number.isInteger(i) || e.ctrlKey) return
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        signal(i, 'wheel', String(e.deltaX || e.deltaY))
        e.preventDefault()
      } else if (config.prefs.activateOnScroll) signal((current = i), 'focus', '')
    },
    { capture: true, passive: false },
  )
  addEventListener(
    'click',
    (e) => {
      const a = e.target.closest?.('a[href]'),
        i = index(e)
      if (
        ready &&
        e.isTrusted &&
        a &&
        Number.isInteger(i) &&
        /^https?:/.test(a.href) &&
        !a.closest('[data-testid=tweetPhoto]')
      ) {
        e.preventDefault()
        e.stopPropagation()
        signal(i, 'link', a.href)
      }
    },
    true,
  )
  report('init')
}
if (window === top && location.origin === 'https://x.com') start()
