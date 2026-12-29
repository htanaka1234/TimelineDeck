;(() => {
  const notice = {}
  const m = window.__mixed,
    base = m.setup
  m.matches = (i, loc) => !!loc && loc.pathname + (loc.search || '') === paths[i]
  m.accept = (i, id) => {
    if (i === 1 || i === 2) {
      const params = new URL(paths[i], location.origin).searchParams
      return id === 'gql-search-' + params.get('q') + '-' + (params.get('f') || 'top')
    }
    return [
      /^home-/,
      null,
      null,
      /notifications-mentions/,
      /notifications-all/,
      /^listTweets-GraphQL-1000-/,
      /^bookmarks$/,
    ][i].test(id)
  }
  m.resolve = ([q, p]) => {
    const i = paths.findIndex((path) => {
      const params = new URL(path, location.origin).searchParams
      return params.get('q') === q && (params.get('f') === 'live' ? 'Latest' : 'Top') === p
    })
    return i < 0 ? null : [i, paths[i]]
  }
  m.key = (i, r) => i + ':' + r.id
  m.props = (i) => (i === 3 || i === 4 ? { onAtTop: () => {} } : {})
  m.bind = (i, a) => {
    if (i !== 3 && i !== 4) return
    const controller = a.find((f) => f.memoizedProps?.updateLastRead)
    const p = controller?.memoizedProps
    if (window.__deckPaths.length === 7 && !window.__native && controller?.stateNode)
      m.deferInstance(controller.stateNode)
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
    m.authorizeRead = (i) => {
      if (reading?.i !== i || reading.started || !m.matches(i, location)) return false
      reading.started = true
      return true
    }
    m.ack = (i, ok) => {
      if (reading?.i === i) reading.finish(ok)
    }
    // Record the official unread entries before the list auto-clears its local
    // unread styling. Reading All also acknowledges the included mentions.
    store.subscribe(() => {
      if (rows[3])
        for (const item of rows[3].mod.selectUnreadEntries(store.getState()))
          if (number(item.entryId) > acknowledged) unread.add(item.entryId)
    })
    m.ids = (i) =>
      rows[i].mod
        .selectEntries(store.getState())
        .filter((e) => /^(tweet|notification)-/.test(e.entryId))
        .map((e) => e.entryId)
    const count = (i) => (i === 4 ? m.count() : unread.size)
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
        if (![1, 2].includes(i) || !q.trim() || !['top', 'live'].includes(mode)) return false
        q = q.trim()
        const next =
          '/search?q=' + encodeURIComponent(q) + '&src=typed_query' + (mode === 'live' ? '&f=live' : '')
        if (paths.includes(next)) return false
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
        i === 0
          ? 'ホーム'
          : i === 5
            ? 'リスト'
            : i === 6
              ? 'ブックマーク'
              : i >= 3
                ? h(
                    'button',
                    {
                      'data-read': i,
                      onClick: () => {
                        m.result = m.read(i)
                      },
                    },
                    i === 3 ? '＠ポスト ' : 'すべて ',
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
                      defaultValue: q.get('q'),
                      style: { width: 112, minWidth: 0, flex: '1 1 auto' },
                    }),
                    h(
                      'select',
                      { name: 'sort', defaultValue: q.get('f') || 'top' },
                      h('option', { value: 'live' }, '最新'),
                      h('option', { value: 'top' }, '話題'),
                    ),
                    h('button', { type: 'submit' }, '検索'),
                  ),
        h('button', { 'data-refresh': i, onClick: () => m.refresh(i) }, '更新'),
      )
    }
    m.detail = () => rows.map((r) => r.id)
    if (window.__deckPaths.length === 7) {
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
