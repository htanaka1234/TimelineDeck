;(() => {
  const one = (label, values) => {
    if (values.length !== 1) throw Error(label + ': ' + values.length + ' candidates')
    return values[0]
  }
  const methods = (obj, ...keys) => keys.every((k) => typeof obj?.[k] === 'function')
  const chunks = one(
    'webpack',
    Object.keys(window).filter(
      (k) =>
        k.startsWith('webpackChunk') && Array.isArray(window[k]) && window[k].push !== Array.prototype.push,
    ),
  )
  let webpack
  window[chunks].push([
    [crypto.randomUUID()],
    {},
    (runtime) => {
      webpack = runtime
    },
  ])
  const cache = window.__componentCache
  const recipe = { modules: {}, bindings: [] }
  const findFactory = (label, keys) => {
    const cached = cache?.modules[label]
    const matches = (fn) => fn && keys.every((k) => String(fn).includes(k))
    const id = matches(webpack.m[cached])
      ? cached
      : one(
          label,
          Object.entries(webpack.m).filter(([, fn]) => matches(fn)),
        )[0]
    recipe.modules[label] = id
    return id
  }
  const reactId = findFactory('React', [
    'react.transitional.element',
    'useLayoutEffect',
    'useState',
    'createElement',
    'useMemo',
    'useReducer',
    'Children=',
    'createElement=',
  ])
  const react = webpack(reactId)
  if (!methods(react, 'memo', 'createElement', 'useState', 'useLayoutEffect', 'useContext'))
    throw Error('React exports')
  const viewportId = findFactory('viewport', [
    'getRect2D',
    'scrollToBottom',
    'getBoundingClientRect',
    'clientHeight',
    'scrollTop',
  ])
  const Box = one(
    'element viewport',
    Object.values(webpack(viewportId)).filter((v) =>
      methods(v?.prototype, 'getRect2D', 'scrollToBottom', 'addScrollListener'),
    ),
  )
  const chain = (node = document) => {
    const d = node.querySelector('article')
    if (!d) return []
    const a = []
    for (let f = d[Object.keys(d).find((k) => k.startsWith('__reactFiber'))]; f; f = f.return) a.push(f)
    return a
  }
  const tree = chain()
  const postType = tree
    .slice()
    .reverse()
    .find((f) => typeof f.type === 'function' && f.memoizedProps?.tweet?.user)?.type
  const hist = tree.find((f) => methods(f.memoizedProps?.history, 'push', 'replace', 'listen'))?.memoizedProps
    .history
  const root = one(
    'layout',
    tree.filter(
      (f) =>
        methods(f.stateNode, 'render', 'forceUpdate') &&
        f.memoizedProps?.history === hist &&
        String(f.stateNode.render).includes('sideNavSupport'),
    ),
  ).stateNode
  if (!hist) throw Error('history')
  const rows = [],
    paths = window.__deckPaths ?? ['/home', '/i/lists/1000', '/i/lists/1001']
  const mixed = window.__mixed
  const matches = (i, loc) => (mixed ? mixed.matches(i, loc) : loc.pathname === paths[i])
  // Only component metadata crosses the renderer boundary. Use the current
  // router context, Redux selectors and notification callbacks on each boot.
  if (mixed) {
    mixed.recipe = () => recipe
    mixed.rebind = (i) => {
      const spec = cache?.bindings[i],
        home = rows[0]
      if (!home || !spec || spec.type !== String(home.T)) return false
      const a = chain()
      if (!matches(i, location)) return false
      const f = a.find((x) => x.type === home.T)
      const mod = f?.memoizedProps?.[spec.prop],
        id = mod?.[spec.key]
      if (
        typeof id !== 'string' ||
        !mixed.accept(i, id) ||
        !a.some((x) => x.memoizedProps?.cacheKey === id || x.memoizedProps?.identifier === id)
      )
        return false
      const route = a.find(
        (x) =>
          x.type === home.RC &&
          x.memoizedProps?.value?.history === hist &&
          matches(i, x.memoizedProps.value.location),
      )?.memoizedProps.value
      if (!route || !a.some((x) => x.type === home.VC && x.memoizedProps?.value?.viewport)) return false
      mixed.bind(i, a, mod)
      rows[i] = { ...home, id, mod, props: { ...f.memoizedProps, header: null, ...mixed.props(i) }, route }
      return true
    }
  }
  const capture = (i) => {
    const a = chain()
    if (!matches(i, location) || !a.length) return false
    const keys = new Set(
      a
        .flatMap((f) => [f.memoizedProps?.cacheKey, f.memoizedProps?.identifier])
        .filter((v) => typeof v === 'string'),
    )
    const candidates = []
    for (const f of a) {
      if (
        typeof f.type !== 'function' ||
        f.stateNode ||
        f.memoizedProps?.history ||
        !String(f.type).includes('history:')
      )
        continue
      for (const [prop, mod] of Object.entries(f.memoizedProps ?? {})) {
        if (
          !mod ||
          typeof mod !== 'object' ||
          Object.values(mod).filter((v) => typeof v === 'function').length < 10
        )
          continue
        const ids = Object.values(mod).filter((id) => typeof id === 'string' && keys.has(id))
        if (ids.length === 1) candidates.push({ f, mod, id: ids[0], prop })
      }
    }
    if (!candidates.length) return false
    const { f, mod, id, prop } = one(
      'timeline',
      mixed ? candidates.filter((c) => c.f.type === rows[0]?.T || !i) : candidates,
    )
    if (mixed ? !mixed.accept(i, id) : i && !id.includes(paths[i].split('/').pop())) return false
    const router = a.find(
      (p) => p.memoizedProps?.value?.history === hist && matches(i, p.memoizedProps.value.location),
    )
    const view = a.find((p) => methods(p.memoizedProps?.value?.viewport, 'getRect2D', 'addScrollListener'))
    if (!router || !view) return false
    if (i && (rows[0].T !== f.type || rows[0].RC !== router.type || rows[0].VC !== view.type))
      throw Error('inconsistent types')
    if (mixed)
      recipe.bindings[i] = { prop, key: Object.keys(mod).find((k) => mod[k] === id), type: String(f.type) }
    mixed?.bind(i, a, mod)
    const binding = action(a)
    rows[i] = {
      id,
      mod,
      props: { ...f.memoizedProps, header: null, ...mixed?.props(i) },
      route: router.memoizedProps.value,
      T: f.type,
      RC: router.type,
      VC: view.type,
    }
    return {
      id,
      component: f.type.name,
      prop,
      refresh: binding.key,
      depth: a.indexOf(f),
      ancestors: a.length,
      methods: Object.keys(mod).filter((k) => typeof mod[k] === 'function'),
    }
  }
  let panes
  const cols = () => panes ?? [...document.querySelectorAll('.col')]
  const action = (a) => {
    const found = new Map()
    for (const f of a)
      for (const [key, fn] of Object.entries(f.memoizedProps ?? {})) {
        if (
          typeof fn === 'function' &&
          !fn.prototype &&
          fn.length === 0 &&
          String(fn).length < 400 &&
          String(fn).includes('"pull_to_refresh"')
        )
          found.set(fn, { fn, key })
      }
    return one(
      'refresh ' + [...found.values()].map((v) => v.key + ':' + String(v.fn).slice(0, 60)).join(','),
      Array.from(found.values()),
    )
  }
  let nextCheck = 0
  function usable(c, i) {
    if (!c?.isConnected || !c.querySelector('article time')) return false
    const nodes = chain(c)
    return (
      nodes.some((f) => f.type === rows[i].T && Object.values(f.memoizedProps).includes(rows[i].mod)) &&
      !!action(nodes)
    )
  }
  function representatives() {
    const list = cols()
    const i = mixed && paths.length === 7 ? 5 : 1
    return (mixed || window.currentRoute === paths[0]) && usable(list[0], 0) && usable(list[i], i)
  }
  const healthy = () => {
    const list = cols()
    if (
      rows.length !== paths.length ||
      list.length !== rows.length ||
      list.some((c) => !c.isConnected || !c.querySelector('article'))
    )
      return false
    panes = list
    const i = nextCheck++ % rows.length
    return usable(list[i], i)
  }
  const delay = (ms) => new Promise((r) => setTimeout(r, ms))
  const requestUpdate = async (i) => {
    const row = rows[i]
    if (!matches(i, location)) hist.push(paths[i])
    for (let t = 0; t < 100; t++) {
      if (window.currentRoute === location.pathname && matches(i, location)) break
      if (t === 99) throw Error('route unavailable')
      await delay(50)
    }
    const a = chain(cols()[i])
    if (!a.some((f) => f.type === row.T && Object.values(f.memoizedProps).includes(row.mod)))
      throw Error('column mismatch')
    const { fn } = action(a)
    const at = Date.now()
    fn()
    return [at, location.pathname]
  }
  function memoizePosts() {
    // Only the connected post view observed on the official timeline.
    const original = react.createElement
    if (!postType || !Object.getOwnPropertyDescriptor(react, 'createElement')?.writable) return false
    const same = (a, b, depth = 0) => {
      if (Object.is(a, b)) return true
      if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || depth >= 10) return false
      const proto = Object.getPrototypeOf(a)
      if (proto !== Object.getPrototypeOf(b) || ![Object.prototype, Array.prototype, null].includes(proto))
        return false
      if (Array.isArray(a) && a.length !== b.length) return false
      const keys = Object.keys(a)
      if (keys.length !== Object.keys(b).length) return false
      for (const k of keys) if (!Object.hasOwn(b, k) || !same(a[k], b[k], depth + 1)) return false
      return true
    }
    // A connected post can update below the memo boundary. Keep its native
    // update rule for state, unknown inputs and any change to displayed data.
    const views = chain().filter(
      (f) =>
        f.memoizedProps?.tweet?.user &&
        f.memoizedProps.viewerUser &&
        f.memoizedProps.location &&
        typeof f.type?.prototype?.shouldComponentUpdate === 'function',
    )
    const entries = chain().filter(
      (f) =>
        f.memoizedProps?.entry &&
        f.memoizedProps.applyFeedbackAction &&
        typeof f.type?.prototype?.shouldComponentUpdate === 'function',
    )

    if (entries.length === 1) {
      const proto = entries[0].type.prototype,
        update = proto.shouldComponentUpdate
      proto.shouldComponentUpdate = function (next, ...rest) {
        if (!inColumn(this) || this.props.entry === next.entry) return update.call(this, next, ...rest)
        // Inserting a post shifts the analytics position of existing entries.
        const prev = this.props.entry
        const equal = prev && next.entry && same(prev, { ...next.entry, position: prev.position })
        return update.call(this, equal ? { ...next, entry: this.props.entry } : next, ...rest)
      }
    }
    const inColumn = (instance) => {
      let node = instance._reactInternals
      while (node && node.memoizedProps?.className !== 'col') node = node.return
      return !!node
    }
    const button = document.querySelector('article [data-testid="like"], article [data-testid="unlike"]')
    const bars = []
    if (button)
      for (let f = button[Object.keys(button).find((k) => k.startsWith('__reactFiber'))]; f; f = f.return) {
        if (
          f.memoizedProps?.tweet &&
          f.memoizedProps.liveCounts &&
          'viewerUserFavCount' in f.memoizedProps &&
          f.type?.prototype?.isPureReactComponent &&
          !f.type.prototype.shouldComponentUpdate
        )
          bars.push(f)
      }
    if (bars.length === 1) {
      // This count is read by the event handler from this.props, not rendered.
      bars[0].type.prototype.shouldComponentUpdate = function (next, state) {
        if (state !== this.state || !inColumn(this)) return true
        return !same(this.props, { ...next, viewerUserFavCount: this.props.viewerUserFavCount })
      }
    }
    if (views.length === 1) {
      const proto = views[0].type.prototype,
        update = proto.shouldComponentUpdate
      proto.shouldComponentUpdate = function (next, state) {
        if (!update.apply(this, arguments)) return false
        const prev = this.props,
          a = prev.tweet,
          b = next.tweet
        if (
          state !== this.state ||
          !a?.user ||
          !b?.user ||
          !next.viewerUser ||
          !prev.viewerUser ||
          a.id_str !== b.id_str ||
          !paths.includes(prev.location?.pathname) ||
          !paths.includes(next.location?.pathname)
        )
          return true
        if (!inColumn(this)) return true
        const other = a.user.id_str !== prev.viewerUser.id_str
        const normalized = {
          ...next,
          location: { ...next.location, pathname: prev.location.pathname, key: prev.location.key },
          tweet:
            a.user.favourites_count === b.user.favourites_count
              ? b
              : { ...b, user: { ...b.user, favourites_count: a.user.favourites_count } },
          viewerUser: other ? { ...next.viewerUser, name: prev.viewerUser.name } : next.viewerUser,
        }
        return !same(prev, normalized)
      }
    }
    const stats = (window.postChecks = {
      same: 0,
      changed: 0,
      guards: [entries.length, views.length, bars.length],
    })
    const stable = react.memo(postType, (a, b) => {
      const equal = same(a, b)
      if (equal) stats.same++
      else stats.changed++
      return equal
    })
    react.createElement = function (type, props) {
      if (type === postType) arguments[0] = stable
      return original.apply(this, arguments)
    }
    return true
  }
  const mount = (stage = false) => {
    let waiting = stage
    const style = document.createElement('style')
    style.textContent = 'html:root {overflow-y:hidden!important}'
    document.head.append(style)
    memoizePosts()
    if (rows.length !== paths.length || new Set(rows.map((r) => r.id)).size !== paths.length)
      throw Error('invalid rows')
    const h = react.createElement
    const Col = react.memo(function ({ i, row }) {
      const [node, set] = react.useState(null)
      const value = react.useMemo(() => node && { viewport: new Box(node) }, [node])
      const { T, VC, RC, route, props } = row
      return h(
        'div',
        { style: { flex: 1, minWidth: 0 } },
        h(
          'div',
          { style: { font: 'bold 20px sans-serif', padding: '10px' } },
          mixed ? mixed.title(i) : i ? 'リスト ' + (999 + i) : 'ホーム',
        ),
        h(
          'div',
          {
            className: 'col',
            ref: set,
            style: { height: 'calc(100vh - 52px)', overflowY: 'auto', border: '1px solid #555' },
          },
          value && h(VC, { value }, h(RC, { value: route }, h(T, props))),
        ),
      )
    })
    function Observer() {
      const { pathname: path, search = '' } = react.useContext(rows[0].RC).location
      react.useLayoutEffect(() => {
        window.currentRoute = path
        window.currentQuery = search
      }, [path, search])
      return null
    }
    root.render = () =>
      h(
        'div',
        {
          style: {
            display: 'flex',
            width: '100vw',
            background: getComputedStyle(document.body).backgroundColor,
            color: 'white',
          },
        },
        h(Observer),
        !waiting && rows.map((r, i) => h(Col, { i, row: r, key: mixed?.key?.(i, r) ?? i })),
      )
    root.forceUpdate()
    if (stage) {
      // Keep the official router active while restoring Redux pages, with deferred tiles unsubscribed.
      window.showRestoredRows = () => {
        delete window.showRestoredRows
        waiting = false
        root.forceUpdate()
      }
      return true
    }
  }
  const top = () =>
    cols().map((c) =>
      [...c.querySelectorAll('article')]
        .filter(
          (a) =>
            a.getBoundingClientRect().bottom > c.getBoundingClientRect().top &&
            a.getBoundingClientRect().top < c.getBoundingClientRect().bottom,
        )
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]
        ?.querySelector('time')
        ?.parentElement.href.split('/')
        .pop(),
    )
  mixed?.setup({ webpack, tree, react, rows, cols, hist, action, chain, render: () => root.forceUpdate() })
  Object.assign(window, {
    singleRefresh: () => {
      action(chain()).fn()
      return Date.now()
    },
    chain,
    rows,
    paths,
    hist,
    capture,
    cols,
    healthy,
    representatives,
    requestUpdate,
    mount,
    visibleIds: top,
  })
  return {
    postType: !!postType,
    writable: !!Object.getOwnPropertyDescriptor(react, 'createElement')?.writable,
    reactId,
    viewportId,
    viewportClass: Box.name,
    version: react.version,
  }
})()
