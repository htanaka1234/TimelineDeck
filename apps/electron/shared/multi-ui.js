;(() => {
  const notice = {}
  let mentions = window.__deckPaths.indexOf('/notifications/mentions')
  const isNotice = (i) => window.__deckPaths[i]?.startsWith('/notifications')
  const search = (i) => window.__deckPaths[i].startsWith('/search?')
  const m = window.__mixed,
    base = m.setup
  m.matches = (i, loc) => !!loc && loc.pathname + (loc.search || '') === paths[i]
  m.accept = (i, id) => {
    if (search(i)) {
      const params = new URL(paths[i], location.origin).searchParams
      return id === 'gql-search-' + params.get('q') + '-' + (params.get('f') || 'top')
    }
    if (paths[i] === '/home')
      return (
        /^home-/.test(id) && (!window.__deckOptions || /following/i.test(id) === window.__deckOptions[i].following)
      )
    if (paths[i] === '/notifications/mentions') return /^notifications-mentions/.test(id)
    if (paths[i] === '/notifications') return /^notifications-all/.test(id)
    if (paths[i] === '/i/history') return id === 'bookmarks'
    return id.startsWith('listTweets-GraphQL-' + paths[i].split('/').pop() + '-')
  }
  m.resolve = ([q, p]) => {
    const i = paths.findIndex((path) => {
      const params = new URL(path, location.origin).searchParams
      return params.get('q') === q && (params.get('f') === 'live' ? 'Latest' : 'Top') === p
    })
    return i < 0 ? null : [i, paths[i]]
  }
  m.key = (i, r) => i + ':' + r.id
  m.copyActions = (i, source) => {
    if (notice[source]) notice[i] = notice[source]
  }
  m.props = (i) => (isNotice(i) ? { onAtTop: () => {} } : {})
  m.bind = (i, a) => {
    if (!isNotice(i)) return
    const controller = a.find((f) => f.memoizedProps?.updateLastRead)
    const p = controller?.memoizedProps
    if (!window.__native && controller?.stateNode) m.deferInstance(controller.stateNode)
    if (!p) throw Error('notification actions unavailable')
    notice[i] = { type: p.notificationsType, read: p.updateLastRead, clear: p.markAllAsRead }
  }
  m.setup = (ctx) => {
    base(ctx)
    const { rows, tree, webpack, render, hist, react, cols } = ctx
    const store = tree.find((f) => f.memoizedProps?.store?.dispatch).memoizedProps.store
    const h = react.createElement
    // A local count of zero can follow a positive badge response when a
    // background column reaches the top. Only a confirmed read clears it.
    const officialCount = m.count
    let lastAck = 0
    m.count = () => {
      const remote = store.getState().badgeCount?.remote
      return remote?.requestedAt > lastAck
        ? (remote.badgeCounts.ntab_unread_count ?? officialCount())
        : officialCount()
    }
    const unread = new Set()
    let acknowledged = -1n,
      reading
    const number = (id) => (/^tweet-\d+$/.test(id) ? BigInt(id.slice(6)) : null)
    m.authorizeRead = (candidate) => {
      const indices = Array.isArray(candidate) ? candidate : [candidate]
      if (!reading || !indices.includes(reading.i) || reading.started || !m.matches(reading.i, location))
        return false
      reading.started = true
      return true
    }
    m.ack = (i, ok) => {
      if (reading && paths[reading.i] === paths[i]) reading.finish(ok)
    }
    // Record the official unread entries before the list auto-clears its local
    // unread styling. Reading All also acknowledges the included mentions.
    store.subscribe(() => {
      if (rows[mentions])
        for (const item of rows[mentions].mod.selectUnreadEntries(store.getState()))
          if (number(item.entryId) > acknowledged) unread.add(item.entryId)
    })
    m.ids = (i) =>
      rows[i].mod
        .selectEntries(store.getState())
        .filter((e) => /^(tweet|notification)-/.test(e.entryId))
        .map((e) => e.entryId)
    const count = (i) => (paths[i] === '/notifications' ? m.count() : unread.size)
    const Badge = ({ i }) =>
      h(
        'span',
        { 'data-count': i },
        react.useSyncExternalStore(store.subscribe, () => count(i)),
      )
    m.read = (i) =>
      m.enqueue(async () => {
        const c = cols()[i],
          a = notice[i]
        if (!a || !c?.getClientRects().length || c.scrollTop > 1 || !count(i)) return false
        await m.select(i)
        const first = rows[i].mod
          .selectEntries(store.getState())
          .find((e) => /^(tweet|notification)-/.test(e.entryId))
        if (!first || first.entryId !== m.state()[i].id || !count(i) || c.scrollTop > 1) return false
        const rect = c.querySelector('article')?.getBoundingClientRect(),
          bounds = c.getBoundingClientRect()
        if (
          !rect ||
          rect.bottom <= bounds.top ||
          rect.top >= bounds.bottom ||
          bounds.left >= innerWidth ||
          bounds.right <= 0
        )
          return false
        const ids = m.ids(i).filter((id) => unread.has(id))
        const confirmed = new Promise((resolve) => {
          const timeout = setTimeout(() => resolve(false), 3000)
          reading = {
            i,
            finish: (ok) => {
              clearTimeout(timeout)
              resolve(ok)
            },
          }
        })
        a.read(a.type)
        const success = await confirmed
        reading = null
        if (!success) {
          await m.badges()
          return false
        }
        lastAck = Date.now()
        for (const id of ids) if (number(id) > acknowledged) acknowledged = number(id)
        for (const id of unread) if (number(id) <= acknowledged) unread.delete(id)
        a.clear?.()
        await m.badges()
        return true
      })
    m.change = (i, q, mode) =>
      m.enqueue(async () => {
        if (!search(i) || !q.trim() || !['top', 'live'].includes(mode)) return false
        q = q.trim()
        const next = '/search?q=' + encodeURIComponent(q) + '&src=typed_query' + (mode === 'live' ? '&f=live' : '')
        if (paths[i] === next) return false
        const other = paths.indexOf(next)
        if (other >= 0) {
          paths[i] = next
          m.resetRefresh(i)
          rows[i] = { ...rows[other] }
          await m.select(i)
          render()
          return rows[i].id
        }
        const factories = Object.entries(webpack.m).filter(
          ([, f]) =>
            String(f).includes('FETCH_SEARCH_GRAPHQL_TIMELINE') && String(f).includes('fetchSearchGraphQL'),
        )
        if (factories.length !== 1) throw Error('ambiguous search module')
        const make = Object.values(webpack(factories[0][0])).find((fn) =>
          String(fn).includes('FETCH_SEARCH_GRAPHQL_TIMELINE'),
        )
        const mod = make({
          query: q,
          querySource: 'typed_query',
          searchMode: mode,
          searchTimelinesGraphQLEnabled: true,
        })
        const old = rows[i],
          prop = Object.keys(old.props).find((k) => old.props[k] === old.mod)
        if (!prop || !mod?.timelineId || !mod.fetchInitial) throw Error('invalid search module')
        m.resetRefresh(i)
        paths[i] = next
        await m.select(i)
        rows[i] = {
          ...old,
          id: mod.timelineId,
          mod,
          props: { ...old.props, [prop]: mod },
          route: { ...old.route, location: hist.location },
        }
        render()
        return mod.timelineId
      })
    const homeTabs = new Map()
    function homeRow(row, following) {
      if (!homeTabs.has(following)) {
        const factories = Object.entries(webpack.m).filter(
          ([, fn]) => String(fn).includes('FETCH_HOME_TIMELINE_GRAPHQL') && String(fn).includes('fetchHomeLatest'),
        )
        if (factories.length !== 1) throw Error('ambiguous home module')
        const make = Object.values(webpack(factories[0][0])).find(
          (fn) => typeof fn === 'function' && String(fn).includes('fetchHomeLatest'),
        )
        const mod = make({ userId: store.getState().session.user_id, sort: following ? 'Popular' : undefined })
        const prop = Object.keys(row.props).find((k) => row.props[k] === row.mod)
        if (
          !prop ||
          !mod?.fetchInitial ||
          !/^home-/.test(mod.timelineId) ||
          /following/.test(mod.timelineId) !== following
        )
          throw Error('invalid home module')
        homeTabs.set(following, { ...row, id: mod.timelineId, mod, props: { ...row.props, [prop]: mod } })
      }
      return { ...homeTabs.get(following) }
    }
    let positions = []
    m.remap = (from, hadHome) => {
      m.remapRefresh(from)
      positions = from.map((i) => positions[i])
      const actions = from.map((i) => notice[i])
      for (const key of Object.keys(notice)) delete notice[key]
      Object.assign(notice, actions)
      mentions = paths.indexOf('/notifications/mentions')
      if (!hadHome) {
        homeTabs.clear()
        positions = []
      }
      if (mentions < 0 || from[mentions] < 0) unread.clear()
    }
    const aligned = new WeakMap()
    m.aligning = new WeakSet()
    function anchor(c) {
      // Width changes can move the centre into the following post. Retain
      // the same reference until the reader moves or the feed changes.
      const prior = aligned.get(c)
      if (prior?.item && c.scrollTop > 0) {
        const el = m.find(c, prior.item.key)
        if (el && Math.abs(el.getBoundingClientRect().top - prior.item.top) <= 1)
          return { ...prior, scroll: c.scrollTop }
      }
      const rect = c.getBoundingClientRect()
      const center = (rect.top + rect.bottom) / 2
      const item = m.measure(c).find((a) => a.bottom > center)
      return { scroll: c.scrollTop, item }
    }
    async function align(c, pos) {
      const cancel = new AbortController()
      cancel.signal.addEventListener('abort', () => m.aligning.delete(c))
      for (const event of ['pointerdown', 'wheel', 'keydown', 'touchstart'])
        c.addEventListener(event, () => cancel.abort(), { signal: cancel.signal, capture: true })
      try {
        for (let frame = 0; frame < 18 && !cancel.signal.aborted; frame++) {
          await new Promise((resolve) => requestAnimationFrame(resolve))
          if (cancel.signal.aborted || !c.isConnected) return
          const el = pos?.item && m.find(c, pos.item.key)
          if (!pos?.scroll) c.scrollTop = 0
          else if (el?.getClientRects().length) {
            const delta = el.getBoundingClientRect().top - pos.item.top
            if (Math.abs(delta) > 0.5) c.scrollTop += delta
          } else if (frame < 5) c.scrollTop = pos.scroll
        }
        if (!cancel.signal.aborted) aligned.set(c, { scroll: c.scrollTop, item: pos?.item })
      } finally {
        cancel.abort()
      }
    }
    m.snapshot = () =>
      cols().map((c) => {
        const { scroll, item } = anchor(c)
        return { scroll, items: scroll && item ? [item] : [] }
      })
    m.restoreMoved = async (i, pos) => {
      const item = pos?.items?.[0]
      const c = document.querySelector('[data-shared-tile="' + i + '"] .col')
      if (!c) return
      m.aligning.add(c)
      if (!item) return align(c, { scroll: 0 })
      for (let n = 0; n < Math.min(6, Math.ceil(pos.scroll / 2000)); n++) {
        const ids = m.ids(i)
        if (ids.includes(item.key)) break
        await m.more(i)
        if (m.ids(i).length <= ids.length) break
      }
      await align(c, { scroll: pos.scroll, item })
    }
    const guards = new WeakMap()
    // The official responsive layout and guest post styles can commit again
    // after the first virtual list measurement, especially across view sizes.
    function guardPosition(c, pos) {
      if (!pos.scroll || !pos.item) return
      const abort = new AbortController()
      const { signal } = abort
      const stop = () => abort.abort()
      const correct = () => {
        if (!c.isConnected || signal.aborted || (!c.scrollTop && !m.aligning.has(c))) return stop()
        const el = m.find(c, pos.item.key)
        if (!el?.getClientRects().length) return
        const delta = el.getBoundingClientRect().top - pos.item.top
        if (Math.abs(delta) > 0.5) c.scrollTop += delta
      }
      const observer = new ResizeObserver(correct)
      const timer = setTimeout(stop, 2400)
      signal.addEventListener('abort', () => {
        clearTimeout(timer)
        observer.disconnect()
        guards.delete(c)
      })
      guards.set(c, stop)
      for (const event of ['wheel', 'pointerdown', 'keydown', 'touchstart'])
        c.addEventListener(event, stop, { signal, capture: true })
      c.addEventListener('load', correct, { signal, capture: true })
      c.addEventListener('scroll', correct, { signal, passive: true })
      observer.observe(c)
      const el = m.find(c, pos.item.key)
      if (el) observer.observe(el)
      const settle = setInterval(correct, 80)
      signal.addEventListener('abort', () => clearInterval(settle))
    }
    m.preserve = (from, refreshing = false) => {
      const old = cols()
      for (const j of refreshing ? from : old.keys()) guards.get(old[j])?.()
      const kept = from.flatMap((j) => {
        const c = old[j]
        if (!c) return []
        const pos = anchor(c)
        if (pos.item) {
          // Keep the reading point at the same distance from the viewport centre.
          const { top, height } = c.getBoundingClientRect()
          const offset = pos.item.top - top - height / 2
          const item = pos.item
          pos.item = {
            ...item,
            get top() {
              const rect = c.getBoundingClientRect()
              return rect.top + rect.height / 2 + offset
            },
          }
        }
        return [{ c, pos }]
      })
      for (const { c, pos } of kept) {
        m.aligning.add(c)
        guardPosition(c, pos)
      }
      return () =>
        Promise.all(
          kept.map(({ c, pos }) => {
            if (refreshing && !guards.has(c)) return m.aligning.delete(c)
            return align(c, pos)
          }),
        )
    }
    m.configure = (next) =>
      m.enqueue(async () => {
        const options = window.__deckOptions
        const changed = []
        for (const [i, config] of next.entries()) {
          const prev = options[i]
          if (
            prev.sidebar === config.sidebar &&
            prev.composer === config.composer &&
            prev.following === config.following
          )
            continue
          const c = cols()[i]
          guards.get(c)?.()
          let pos = anchor(c)
          if (prev.following !== config.following) {
            await m.select(i)
            homeTabs.set(prev.following, rows[i])
            const history = (positions[i] ??= new Map())
            history.set(prev.following, pos)
            pos = history.get(config.following)
            rows[i] = homeRow(rows[i], config.following)
            m.resetRefresh(i)
          }
          options[i] = config
          changed.push({ c, pos })
        }
        if (changed.length) {
          for (const { c } of changed) m.aligning.add(c)
          render()
          await Promise.all(changed.map(({ c, pos }) => align(c, pos)))
        }
        return true
      })
    const label = (ja, en) => (window.__deckEnglish ? en : ja)
    m.title = (i) => {
      const q = new URL(paths[i], location.origin).searchParams
      return h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: 32,
            whiteSpace: 'nowrap',
            gap: 4,
            minWidth: 0,
          },
        },
        paths[i] === '/home'
          ? window.__deckOptions?.[i]?.following
            ? label('フォロー中', 'Following')
            : label('ホーム', 'Home')
          : paths[i].startsWith('/i/lists/')
            ? h('span', { 'data-list': true }, label('リスト', 'List') + ' ' + paths[i].split('/').at(-1))
            : paths[i] === '/i/history'
              ? label('ブックマーク', 'Bookmarks')
              : isNotice(i)
                ? h(
                    'button',
                    {
                      'data-read': i,
                      title: label('先頭で既読にする', 'Mark as read at the top'),
                      onClick: () => {
                        m.result = m.read(i)
                      },
                    },
                    paths[i] === '/notifications/mentions'
                      ? label('＠ポスト ', 'Mentions ')
                      : label('すべて ', 'All '),
                    h(Badge, { i }),
                  )
                : h(
                    'form',
                    {
                      'data-form': i,
                      style: { display: 'flex', alignItems: 'center', minWidth: 0, gap: 2 },
                      onSubmit: (e) => {
                        e.preventDefault()
                        const f = e.currentTarget.elements
                        m.result = m.change(i, f.term.value, f.sort.value)
                      },
                    },
                    h('input', {
                      name: 'term',
                      'aria-label': label('検索語', 'Search terms'),
                      defaultValue: q.get('q'),
                      style: { width: 112, minWidth: 0, flex: '1 1 auto' },
                    }),
                    h(
                      'select',
                      {
                        name: 'sort',
                        'aria-label': label('並び順', 'Sort by'),
                        defaultValue: q.get('f') || 'top',
                      },
                      h('option', { value: 'live' }, label('最新', 'Latest')),
                      h('option', { value: 'top' }, label('話題', 'Top')),
                    ),
                    h('button', { type: 'submit' }, label('検索', 'Search')),
                  ),
        h(
          'button',
          {
            'data-refresh': i,
            onClick: () => m.refresh(i),
            title: label('更新', 'Refresh'),
            'aria-label': label('更新', 'Refresh'),
          },
          h(
            'svg',
            {
              viewBox: '0 0 24 24',
              width: 17,
              height: 17,
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 2,
              strokeLinecap: 'round',
              strokeLinejoin: 'round',
              'aria-hidden': true,
            },
            h('path', { d: 'M20 10a8 8 0 1 0-1 6 M20 4v6h-6' }),
          ),
        ),
      )
    }
    m.detail = () => rows.map((r) => r.id)
    {
      const entry = (a) =>
        ctx
          .chain({ querySelector: () => a })
          .map((f) => f.memoizedProps?.entry?.entryId)
          .find((id) => /^(tweet|notification)-\d+$/.test(id))
      m.measure = (c) =>
        [...c.querySelectorAll('article')].flatMap((a) => {
          const key = entry(a),
            { top, bottom } = a.getBoundingClientRect()
          return key && bottom > top ? [{ id: key.split('-')[1], key, top, bottom }] : []
        })
      m.find = (c, key) => [...c.querySelectorAll('article')].find((a) => entry(a) === key)
      m.more = async (i) => {
        await m.select(i)
        await store.dispatch(rows[i].mod.fetchBottom())
      }
    }
  }
})()
