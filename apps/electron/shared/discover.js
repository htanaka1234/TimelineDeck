;(() => {
  const one = (label, values) => {
    if (values.length !== 1) throw Error(label + ': ' + values.length + ' candidates')
    return values[0]
  }
  const methods = (obj, ...keys) => keys.every((k) => typeof obj?.[k] === 'function')
  const chunks = one(
    'webpack',
    Object.keys(window).filter(
      (k) => k.startsWith('webpackChunk') && Array.isArray(window[k]) && window[k].push !== Array.prototype.push,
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
  let primary =
    window.__deckPrimary ??
    (paths.includes('/home') ? paths.indexOf('/home') : paths.findIndex((p) => p.startsWith('/i/lists/')))
  const tileKeys = window.__deckKeys
  const options = window.__deckOptions ?? []
  const mixed = window.__mixed
  let navigation,
    composer,
    clicks = 0,
    nextClick = 0
  function selectHome(i = primary) {
    const label = options[i]?.following ? /^(フォロー中|following)$/i : /^(おすすめ|for you)$/i
    const tab = [...document.querySelectorAll('main [role=tablist] [role=tab]')].find(
      (t) => label.test(t.textContent.trim()) || label.test(t.getAttribute('aria-label')?.trim()),
    )
    if (!tab) return false
    if (tab.getAttribute('aria-selected') === 'true') return true
    if (clicks < 2 && performance.now() >= nextClick && tab.getAttribute('aria-selected') === 'false') {
      clicks++
      nextClick = performance.now() + 1500
      tab.click()
    }
    return false
  }
  // Capture the outer connected components, not the editable DOM or a stale editor instance.
  function captureChrome(scope = document) {
    const feed = new Set(chain(scope))
    function branch(selector, match) {
      const nodes = chain({ querySelector: () => scope.querySelector(selector) })
      const join = nodes.findIndex((n) => feed.has(n) || feed.has(n.alternate))
      if (join < 0) return
      const f = nodes
        .slice(0, join)
        .reverse()
        .find((n) => n.elementType && match(n.memoizedProps))
      if (f) return { type: f.elementType, props: f.memoizedProps }
    }
    if (options.length) {
      navigation ??= branch('header[role=banner]', (p) => p && Object.hasOwn(p, 'forceCollapsed'))
      if (!navigation && options.some((o) => o.sidebar)) return false
    }
    if (options.length && paths[primary] === '/home') {
      composer = branch(
        '[data-testid=tweetTextarea_0]',
        (p) => p?.history === hist && p.location?.pathname === '/home',
      )
      if (!composer && options[primary]?.composer) return false
    }
    return true
  }
  const chromeReady = () =>
    options.every((o, i) => {
      const tile = cols()[i]?.parentElement
      return (
        (!o.sidebar || tile?.querySelector('header[role=banner]')) &&
        (!o.composer || tile?.querySelector('[data-testid=tweetTextarea_0]'))
      )
    })
  const matches = (i, loc) => (mixed ? mixed.matches(i, loc) : loc.pathname === paths[i])
  // Only component metadata crosses the renderer boundary. Use the current
  // router context, Redux selectors and notification callbacks on each boot.
  if (mixed) {
    mixed.recipe = () => recipe
    mixed.duplicate = (i) => {
      const other = rows.findIndex((row, j) => j !== i && row && paths[j] === paths[i] && mixed.accept(i, row.id))
      if (other < 0) return false
      // The module and official route are shared. The React binding must
      // remain distinct because each column wraps its own paging callbacks.
      rows[i] = { ...rows[other] }
      recipe.bindings[i] = recipe.bindings[other] ?? cache?.bindings[other]
      mixed.copyActions(i, other)
      return true
    }
    mixed.rebind = (i) => {
      const spec = cache?.bindings[i],
        home = rows[primary]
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
  const capture = (i, scope = document) => {
    const a = chain(scope)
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
      mixed ? candidates.filter((c) => c.f.type === rows[primary]?.T || i === primary) : candidates,
    )
    if (mixed ? !mixed.accept(i, id) : i && !id.includes(paths[i].split('/').pop())) return false
    const router = a.find(
      (p) => p.memoizedProps?.value?.history === hist && matches(i, p.memoizedProps.value.location),
    )
    const view = a.find((p) => methods(p.memoizedProps?.value?.viewport, 'getRect2D', 'addScrollListener'))
    if (!router || !view) return false
    if (
      i !== primary &&
      (rows[primary].T !== f.type || rows[primary].RC !== router.type || rows[primary].VC !== view.type)
    )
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
  const cols = () => [...document.querySelectorAll('.col')]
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
  // X shows this only after a timeline has loaded without any posts.
  const blank = (scope = document) =>
    !scope.querySelector('article') &&
    !!scope.querySelector('[data-testid=emptyState],[data-testid=empty_state_header_text]')
  // While the router changes screens, the previous timeline's message can still be on the page.
  let blankAt
  const vacant = (i, scope = document) => {
    if (!matches(i, location) || !blank(scope)) {
      blankAt = undefined
      return false
    }
    if (blankAt?.i !== i) blankAt = { i, time: performance.now() }
    return performance.now() - blankAt.time >= 1500
  }
  // Every tile either shows posts or has settled on X's empty message.
  const settled = () => {
    const list = cols()
    return list.length === paths.length && list.every((c) => c.querySelector('article') || blank(c))
  }
  let nextCheck = 0
  function usable(c, i) {
    if (!c?.isConnected || !c.querySelector('article')) return false
    const nodes = chain(c)
    return (
      nodes.some(
        (f) =>
          f.type === rows[i].T &&
          Object.values(f.memoizedProps).includes(renderedModules.get(rows[i]) ?? rows[i].mod),
      ) && !!action(nodes)
    )
  }
  function representatives() {
    const list = cols()
    const i = paths.findIndex((p) => p.startsWith('/i/lists/'))
    return usable(list[primary], primary) && (i < 0 || usable(list[i], i))
  }
  const healthy = () => {
    const list = cols()
    if (
      rows.length !== paths.length ||
      list.length !== rows.length ||
      list.some((c) => !c.isConnected) ||
      rows.some((row) => typeof row?.mod?.selectEntries !== 'function')
    )
      return false
    const i = nextCheck % rows.length
    // A search from the header has no posts while loading, or when nothing matches.
    // React can also replace a column then, so stay on it until it is usable.
    if (list[i].querySelector('article') && !usable(list[i], i)) return false
    nextCheck++
    return true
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
    const c = cols()[i]
    if (c && !c.querySelector('article')) {
      // There is no post to find X's own refresh action from.
      if (blank(c)) await mixed.reload(i)
      return [Date.now(), location.pathname]
    }
    const a = chain(c)
    if (
      !a.some(
        (f) => f.type === row.T && Object.values(f.memoizedProps).includes(renderedModules.get(row) ?? row.mod),
      )
    )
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
  let fitBuffer
  mixed.reduceBuffer = (ratio = 0.75, fitStacks = false) => {
    const owner = chain().find(
      (f) =>
        f.memoizedProps?.list &&
        f.type?.defaultProps?.preferredOffscreenToViewportRatio > 1 &&
        f.stateNode?.render,
    )
    if (!owner || !Number.isFinite(owner.type.defaultProps.minimumOffscreenToViewportRatio)) return null
    const type = owner.type,
      defaults = type.defaultProps
    const apply = (stacked, target = ratio) => {
      // On short tiles, changing the render range again at scroll end
      // remounts many of the same posts. Keep both ranges equal there.
      const preferred = Math.min(
        defaults.preferredOffscreenToViewportRatio,
        Math.max(target, defaults.minimumOffscreenToViewportRatio),
      )
      const minimum = stacked ? preferred : defaults.minimumOffscreenToViewportRatio
      if (
        type.defaultProps.preferredOffscreenToViewportRatio === preferred &&
        type.defaultProps.minimumOffscreenToViewportRatio === minimum
      )
        return
      type.defaultProps = {
        ...defaults,
        minimumOffscreenToViewportRatio: minimum,
        preferredOffscreenToViewportRatio: preferred,
      }
    }
    // Air only needs the minimum range while visiting temporary routes.
    apply(false, fitStacks === 'compact' ? defaults.minimumOffscreenToViewportRatio : ratio)
    if (fitStacks)
      fitBuffer = (boxes) => {
        // All tiles share the virtualizer defaults. Avoid enlarging the
        // range on tall feeds in a mixed deck.
        const height = Math.max(...boxes.map((box) => box[3]))
        const bottom = Math.max(...boxes.map((box) => box[2] + box[3]))
        const short = boxes.some((box) => box[3] > 0 && box[3] * 2.5 <= bottom)
        const stacked = height > 0 && bottom >= 1.5 * height
        // Half-height feeds remount fewer posts with Electron's wider range.
        // Very short feeds can use one viewport on both platforms.
        if (stacked && !short && fitStacks !== 'compact') apply(true, 1.5)
        else apply(stacked && short)
      }
    window.restoreBuffer = () => {
      fitBuffer = undefined
      type.defaultProps = defaults
      delete window.restoreBuffer
    }
    return [defaults.preferredOffscreenToViewportRatio, type.defaultProps.preferredOffscreenToViewportRatio]
  }
  const renderedModules = new WeakMap()
  const paging = new Map()
  const mount = (stage = false) => {
    let waiting = stage
    const style = document.createElement('style')
    const color = getComputedStyle(
      document.querySelector('article time')?.closest('article')?.querySelector('[data-testid=tweetText]') ??
        document.body,
    ).color
    const background = getComputedStyle(document.body).backgroundColor
    style.textContent = `
      html:root,html:root body,html:root #react-root {background:transparent!important}
      html:root {overflow:hidden!important}
      [data-shared-tile] {box-sizing:border-box;box-shadow:inset -1px 0 color-mix(in srgb,currentColor 18%,transparent)}
      [data-shared-tile] {height:100vh;display:flex;flex-direction:column;background:${background}}
      [data-shared-tile]>.deck-heading{flex:none}
      [data-shared-tile]>.deck-compose {flex:none;max-height:45%;overflow:auto;border-bottom:1px solid #8998a84d}
      [data-shared-tile]>.deck-side {position:absolute;inset:0 auto 0 0;width:72px;transform:translateZ(0);overflow:hidden}
      [data-shared-tile]>.deck-side header {width:72px!important;max-width:72px!important}
      [data-shared-tile] .col {flex:1;min-height:0;scrollbar-width:thin;overscroll-behavior:contain}
      .deck-heading {font:600 15px/1.3 system-ui,sans-serif;padding:10px 8px;box-sizing:border-box;
        height:52px;border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent)}
      .deck-heading :is(button,select,input) {font:inherit;font-size:13px;box-sizing:border-box;
        height:30px;border:0;border-radius:16px;color:inherit;padding:0 8px;background:transparent}
      .deck-heading :is(button,select) {cursor:pointer;flex-shrink:0}
      .deck-heading :is(input,select) {background:color-mix(in srgb,currentColor 9%,transparent);font-weight:400}
      .deck-heading form {flex:1}
      .deck-heading option {color:CanvasText;background:Canvas}
      .deck-heading :is(button,select):hover {background:color-mix(in srgb,#1d9bf0 18%,transparent)}
      .deck-heading button[type=submit] {color:#1d9bf0}
      .deck-heading [data-refresh] {display:grid;place-items:center;width:30px;padding:0}
      .deck-heading [data-read] {font-size:15px}
      .deck-heading [data-count] {padding:2px 6px;background:#1d9bf0;color:white;font-size:12px;border-radius:10px}
      .deck-heading [data-list] {overflow:hidden;text-overflow:ellipsis}
    `
    document.head.append(style)
    const sizing = document.createElement('style')
    document.head.append(sizing)
    let previous = []
    window.deckSize = (boxes, preserve = false) => {
      fitBuffer?.(boxes)
      const changed = boxes.flatMap((box, i) =>
        previous[i] && box.slice(0, 4).some((v, k) => v !== previous[i][k]) ? [i] : [],
      )
      const restore = preserve && changed.length && mixed?.preserve(changed)
      previous = boxes
      sizing.textContent = boxes
        .map(
          ([left, width, top = 0, height, ...insets], i) =>
            '[data-shared-tile="' +
            i +
            '"]{position:absolute;top:' +
            top +
            'px;left:' +
            left +
            'px;width:' +
            width +
            'px;' +
            (height == null ? '' : 'height:' + height + 'px;') +
            (insets.some((n) => n > 0)
              ? 'clip-path:inset(' + insets.map((n) => Math.max(0, n) + 'px').join(' ') + ');'
              : '') +
            '}',
        )
        .join('\n')
      if (restore) return restore()
    }
    memoizePosts()
    if (
      rows.length !== paths.length ||
      paths.some((_, i) => !rows[i] || (tileKeys && !mixed.accept(i, rows[i].id)))
    )
      throw Error('invalid rows')
    const h = react.createElement
    const Col = react.memo(function ({ i, row, chrome }) {
      const hasEditor = react.useRef(false)
      if (chrome?.composer) hasEditor.current = true
      const [node, set] = react.useState(null)
      const value = react.useMemo(() => node && { viewport: new Box(node) }, [node])
      const { T, VC, RC, route } = row
      const props = react.useMemo(() => {
        const { props, mod } = row
        if (!node || !mixed?.aligning || !mod.fetchBottom) return props
        const prop = Object.keys(props).find((k) => props[k] === mod)
        if (!prop) return props
        // Ignore virtualizer edge callbacks caused by our own scroll corrections.
        const fetchBottom = (...args) => {
          if (mixed.aligning.has(node)) return () => Promise.resolve()
          if (!rows.some((other) => other && other !== row && other.id === row.id)) return mod.fetchBottom(...args)
          // Recheck after virtual rows and post filters have settled. Both
          // viewports may have reported the same edge during the layout pass.
          return (dispatch) => {
            const pending = paging.get(row.id)
            if (pending) {
              pending.nodes.add(node)
              return pending.task
            }
            const nodes = new Set([node])
            const task = new Promise((resolve) => setTimeout(resolve, 150))
              .then(() => {
                if (!rows.includes(row)) return
                for (const c of nodes) {
                  if (
                    c.isConnected &&
                    c.clientHeight &&
                    !mixed.aligning.has(c) &&
                    c.scrollHeight - c.scrollTop <= 3 * c.clientHeight
                  )
                    return dispatch(mod.fetchBottom(...args))
                }
              })
              .finally(() => paging.delete(row.id))
            paging.set(row.id, { nodes, task })
            return task
          }
        }
        const wrapped = { ...mod, fetchBottom }
        renderedModules.set(row, wrapped)
        return { ...props, [prop]: wrapped }
      }, [node, row])
      return h(
        'div',
        { 'data-shared-tile': i, style: { flex: 1, minWidth: 0, paddingLeft: chrome?.sidebar ? 72 : 0 } },
        chrome?.sidebar &&
          h(
            'div',
            { className: 'deck-side' },
            h(RC, { value: route }, h(navigation.type, { ...navigation.props, forceCollapsed: true })),
          ),
        h('div', { className: 'deck-heading' }, mixed ? mixed.title(i) : i ? 'リスト ' + (999 + i) : 'ホーム'),
        hasEditor.current &&
          h(
            'div',
            {
              className: 'deck-compose',
              hidden: !chrome.composer,
              onFocusCapture: () => mixed.select(i),
              onPointerDownCapture: () => mixed.select(i),
            },
            h(RC, { value: route }, h(composer.type, composer.props)),
          ),
        h(
          'div',
          {
            className: 'col',
            ref: set,
            style: { height: 'auto', overflowY: 'auto' },
          },
          value && h(VC, { value }, h(RC, { value: route }, h(T, { ...props, key: row.id }))),
        ),
      )
    })
    const official = root.render.bind(root)
    // X requests frames without end while it has no root element. Give it ours in place of the official layout's.
    const setAppRoot = tree.find((f) => typeof f.memoizedProps?.onAppRootRef === 'function')?.memoizedProps
      .onAppRootRef
    let appRoot
    const appRootRef = (el) => {
      appRoot = el
      setAppRoot?.(el)
    }
    const RouterContext = rows[primary].RC
    // Supply the tile's width to the official route so it does not mount
    // a second column of recommendations for the full deck width.
    const sizingModule =
      tileKeys &&
      Object.keys(webpack.m).find((k) => {
        const code = String(webpack.m[k])
        return (
          code.includes('containerHeight') &&
          code.includes('containerWidth') &&
          code.includes('createContext') &&
          code.includes('nativeEvent.layout')
        )
      })
    const sizeContext =
      sizingModule && Object.values(webpack(sizingModule)).find((x) => x?.Provider && x?.Consumer)
    let acquiring = -1,
      tileWidth = 0,
      geometryTop = 0,
      tileHeight = 0,
      geometryLeft = 0
    function Observer() {
      const { pathname: path, search = '' } = react.useContext(RouterContext).location
      react.useLayoutEffect(() => {
        window.currentRoute = path
        window.currentQuery = search
      }, [path, search])
      // The official detail route takes the root element over, and clears it when it closes.
      react.useLayoutEffect(() => {
        if (appRoot) setAppRoot?.(appRoot)
      })
      if (acquiring >= 0 && path + search === paths[acquiring])
        return h(
          'div',
          {
            'data-deck-acquire': true,
            inert: true,
            style: {
              position: 'fixed',
              top: geometryTop,
              left: geometryLeft,
              width: tileWidth,
              height: tileHeight,
              overflow: 'hidden',
              pointerEvents: 'none',
            },
          },
          h(
            'main',
            null,
            sizeContext
              ? h(
                  sizeContext.Provider,
                  { value: { containerWidth: tileWidth, containerHeight: tileHeight } },
                  root.props.children,
                )
              : root.props.children,
          ),
        )
      // Only render the official detail route while a quoted video needs a player.
      if (document.getElementById('deck-media') && /^\/.+\/status\/\d+/.test(path))
        return h(
          'div',
          { 'data-deck-detail': true, style: { position: 'fixed', inset: 0, zIndex: 9999, overflow: 'auto' } },
          official(),
        )
      return null
    }
    root.render = () =>
      h(
        'div',
        {
          ref: appRootRef,
          style: {
            display: 'flex',
            width: '100vw',
            background: 'transparent',
            color,
          },
        },
        h(Observer),
        !waiting &&
          rows.map(
            (r, i) =>
              r &&
              h(Col, {
                i,
                row: r,
                chrome: options[i],
                key: tileKeys?.[i] ?? (paths[i] === '/home' ? i : (mixed?.key?.(i, r) ?? i)),
              }),
          ),
      )
    if (tileKeys)
      mixed.reconcile = ({ from, paths: next, keys, options: chrome, geometry, saved, primary: nextPrimary }) =>
        mixed.enqueue(async () => {
          const restore = mixed.restoreTiles
          delete mixed.restoreTiles
          const prev = from.map((i) => rows[i] ?? null)
          const bindings = from.map((i) => recipe.bindings[i] ?? cache?.bindings[i])
          const keepHome = from.includes(paths.indexOf('/home')) && paths.includes('/home')
          const prior = from.map((j, i) => options[j] ?? chrome[i])
          primary = nextPrimary
          rows.splice(0, rows.length, ...prev)
          paths.splice(0, paths.length, ...next)
          options.splice(0, options.length, ...prior)
          tileKeys.splice(0, tileKeys.length, ...keys)
          recipe.bindings = bindings
          mixed.remap(from, keepHome)
          window.deckSize(geometry)
          root.forceUpdate()
          // Mount the real route only for the new binding. Reuse the existing
          // router and store, leaving the other keyed columns mounted throughout.
          const additions = from
            .flatMap((j, i) => (j < 0 ? [i] : []))
            .sort((a, b) => Number(b === primary) - Number(a === primary))
          await restore()
          for (const i of additions) {
            if (mixed.duplicate(i)) {
              await new Promise((resolve) => root.forceUpdate(resolve))
              await mixed.restoreMoved(i, saved[i])
              continue
            }
            await mixed.select(i)
            geometryTop = geometry[i][2]
            tileHeight = geometry[i][3]
            geometryLeft = geometry[i][0]
            tileWidth = Math.min(geometry[i][1], 620)
            acquiring = i
            clicks = nextClick = 0
            root.forceUpdate()
            try {
              for (let attempt = 0; attempt < 320; attempt++) {
                await delay(30)
                const scope = document.querySelector('[data-deck-acquire]')
                if (!scope) continue
                if (paths[i] === '/home' && (!selectHome(i) || !captureChrome(scope))) continue
                if (capture(i, scope)) break
                if (vacant(i, scope)) {
                  mixed.empty = [i]
                  throw Error('Empty timeline')
                }
              }
              if (!rows[i]) throw Error('Missing added timeline ' + i)
            } finally {
              acquiring = -1
              root.forceUpdate()
            }
            if (saved[i]?.scroll) {
              await new Promise((resolve) => root.forceUpdate(resolve))
              await mixed.restoreMoved(i, saved[i])
            }
          }
          if (!paths.includes(location.pathname + location.search)) await mixed.select(primary)
          return true
        })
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
    selectHome,
    captureChrome,
    chromeReady,
    cols,
    healthy,
    vacant,
    settled,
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
