const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Serialize the official transports before the first route is mounted. Recheck
// the route at send time, since another tile may have moved the router meanwhile.
export function traffic(getConfig) {
  let tail = Promise.resolve(),
    mounted = false
  let listSent
  const add = (op, job) => {
    // The official list route starts its metadata request immediately after
    // sending the timeline. Wait for both before leaving the route.
    if (op === 'ListByRestId' && listSent) {
      const task = listSent.then(() => job(() => {}))
      listSent = undefined
      tail = Promise.allSettled([tail, task]).then(() => {})
      return task
    }
    const sent = Promise.withResolvers()
    listSent = op === 'ListLatestTweetsTimeline' ? sent.promise : undefined
    // Web Locks span the individual fallback views in the same WebView2 profile.
    const task = tail.then(() => navigator.locks.request('timelinedeck:timeline', () => job(sent.resolve)))
    tail = task.then(
      () => sent.resolve(),
      () => sent.resolve(),
    )
    return task
  }
  const match = (url) =>
    /\/(HomeTimeline|HomeLatestTimeline|ListLatestTweetsTimeline|NotificationsTimeline|Bookmarks|SearchTimeline|ListByRestId|ViewerBadgeCounts|last_seen_cursor\.json)(?:\?|$)/.exec(
      url,
    )?.[1]
  async function prepare(op, url, body) {
    const m = window.__mixed
    if (getConfig && op === 'last_seen_cursor.json' && (!mounted || !getConfig()?.active))
      throw Error('Inactive notification')
    if (!getConfig || !m?.select || op === 'ListByRestId' || op === 'ViewerBadgeCounts') return -1
    let v =
      new URL(url, location.href).searchParams.get('variables') ??
      (typeof body === 'string' && body[0] === '{' ? JSON.parse(body).variables : null)
    if (typeof v === 'string') v = JSON.parse(v)
    let path
    if (op === 'last_seen_cursor.json') {
      path = url.includes('/mentions/') ? '/notifications/mentions' : '/notifications'
      const indices = paths.flatMap((p, i) => (p === path && getConfig().tiles[i]?.visible ? [i] : []))
      if (!m.authorizeRead(indices)) throw Error('Inactive notification')
      return indices[0]
    }
    if (op === 'ListLatestTweetsTimeline') path = '/i/lists/' + v.listId
    if (op === 'Bookmarks') path = '/i/history'
    if (op === 'NotificationsTimeline')
      path = v.timeline_type === 'Mentions' ? '/notifications/mentions' : '/notifications'
    if (op === 'SearchTimeline') path = m.resolve([v.rawQuery, v.product])?.[1]
    if (op.startsWith('Home')) path = '/home'
    const i = paths.indexOf(path)
    if (i < 0) throw Error('Unknown route')
    if (mounted) await m.select(i)
    if (!m.matches(i, location)) throw Error('Inactive route')
    return i
  }
  function finish(op, i, ok) {
    if (i < 0) return
    if (op === 'last_seen_cursor.json') window.__mixed.ack(i, ok)
    else if (ok) window.__mixed.received(i)
  }
  const xhr = XMLHttpRequest.prototype,
    open = xhr.open,
    send = xhr.send
  const urls = new WeakMap()
  xhr.open = function (method, url, ...rest) {
    urls.set(this, String(url))
    return open.call(this, method, url, ...rest)
  }
  xhr.send = function (body) {
    const url = urls.get(this),
      op = match(url)
    if (!op) return send.call(this, body)
    add(op, async (sent) => {
      if (this.readyState !== 1 || urls.get(this) !== url) return
      const i = await prepare(op, url, body)
      if (this.readyState !== 1) return
      await new Promise((resolve) => {
        this.addEventListener(
          'loadend',
          () => {
            resolve()
            finish(op, i, this.status === 200)
          },
          { once: true },
        )
        send.call(this, body)
        sent()
      })
    }).catch(() => {
      this.abort()
      this.dispatchEvent(new Event('error'))
    })
  }
  const fetchPage = window.fetch.bind(window)
  window.fetch = (input, init) => {
    const url = String(input.url ?? input),
      op = match(url)
    if (!op) return fetchPage(input, init)
    return add(op, async (sent) => {
      const i = await prepare(
        op,
        url,
        init?.body ?? (input instanceof Request ? await input.clone().text() : null),
      )
      const fetching = fetchPage(input, init)
      sent()
      const response = await fetching
      if (response.body) await response.clone().body.pipeTo(new WritableStream())
      finish(op, i, response.ok)
      return response
    })
  }
  return {
    mount() {
      mounted = true
    },
    async idle() {
      let current
      do {
        current = tail
        await current
        await delay(25)
      } while (current !== tail)
    },
  }
}
