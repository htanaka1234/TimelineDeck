;(() => {
  let store, badge, selector
  // Keep in step with noticeText in packages/guest/src/guest.ts.
  const noticeText =
    /^(?:(?:[\d,]+\+?件の(?:新しい|新着)?|新しい|新着)ポストを表示(?:する)?|[\d,]+件のポスト|Show(?:[\d,]+\+?)?(?:new)?posts?)$/i
  const isNotice = (button) =>
    !button.closest('article,[role=dialog]') &&
    [button.textContent, button.getAttribute('aria-label')].some(
      (text) => text && noticeText.test(text.normalize('NFKC').replace(/[\s\u200e\u200f]/g, '')),
    )
  const mixed = (window.__mixed = {
    setup({ webpack, tree, react, rows, cols, hist, action, chain }) {
      store = tree.find((f) => f.memoizedProps?.store?.dispatch).memoizedProps.store
      const mod = (term) => Object.entries(webpack.m).find(([, f]) => String(f).includes(term))?.[0]
      const api = Object.values(webpack(mod('rweb/badgeCount/REMOTE_COUNTS_RECEIVED')))
      badge = api.find((f) => String(f).includes('FETCH_BADGE_COUNT'))
      selector = api.find((f) => String(f).includes('ntab_unread_count') && String(f).includes('localNtab'))
      mixed.badges = async () => {
        await store.dispatch(badge())
        return mixed.count()
      }
      mixed.count = () => selector(store.getState())
      const layout = tree.find(
        (f) =>
          f.memoizedProps?.history === hist &&
          f.stateNode?.forceUpdate &&
          String(f.stateNode.render).includes('sideNavSupport'),
      ).stateNode
      mixed.deferInstance = (obj) => {
        const proto = Object.getPrototypeOf(obj)
        const keys = Object.getOwnPropertyNames(proto).filter(
          (k) =>
            k !== 'constructor' &&
            String(Object.getOwnPropertyDescriptor(proto, k).value).includes('hasUnclearedRemoteNtabCount'),
        )
        if (keys.length !== 1) throw Error('unknown read lifecycle')
        obj[keys[0]] = () => {}
      }
      mixed.defer = async (type) => {
        const found = new Set()
        for (let j = 0; j < 120; j++) {
          const pending = [layout._reactInternals, layout._reactInternals?.alternate]
          while (pending.length) {
            const f = pending.pop()
            if (!f) continue
            if (f.child) pending.push(f.child)
            if (f.sibling) pending.push(f.sibling)
            const obj = f.stateNode
            if (obj?.props?.updateLastRead)
              found.add(
                JSON.stringify([type, obj.props.notificationsType, obj.props.notificationsModule?.timelineId]),
              )
            if (
              !obj?.props?.updateLastRead ||
              !obj.props.notificationsModule ||
              !obj.props.notificationsModule.timelineId?.startsWith('notifications-' + type + '-')
            )
              continue
            mixed.deferInstance(obj)
            return [obj.props.notificationsType, obj.props.notificationsModule.timelineId]
          }
          await new Promise((r) => setTimeout(r, 15))
        }
        throw Error('notification controller unavailable ' + [...found])
      }
      mixed.select = async (i) => {
        if (!mixed.matches(i, location)) hist.push(paths[i])
        for (let n = 0; n < 100; n++) {
          if (
            mixed.matches(i, location) &&
            ((!cols().length && !window.showRestoredRows) ||
              (window.currentRoute === location.pathname && window.currentQuery === location.search))
          )
            return location.pathname + location.search
          await new Promise((r) => setTimeout(r, 15))
        }
        throw Error('route timeout ' + i)
      }
      let queue = Promise.resolve()
      const enqueue = (job) => {
        const task = queue.then(job)
        queue = task.catch((e) => {
          mixed.error = String(e)
        })
        return task
      }
      mixed.enqueue = enqueue
      mixed.reload = (i) => store.dispatch(rows[i].mod.fetchInitial())
      mixed.log = []
      const lastTop = [],
        updated = []
      mixed.remapRefresh = (from) => {
        for (const list of [lastTop, updated]) list.splice(0, list.length, ...from.map((i) => list[i]))
      }
      mixed.resetRefresh = (i) => {
        lastTop[i] = undefined
        updated[i] = undefined
      }
      mixed.received = (i) => {
        updated[i] = Date.now()
      }
      let timer,
        running = false
      mixed.start = (period = 60000) => {
        if (timer) return
        timer = setInterval(async () => {
          if (running) return
          running = true
          const since = Date.now() - period
          try {
            for (let i = 0; i < rows.length; i++) await mixed.refresh(i, true, since)
            mixed.rounds = (mixed.rounds || 0) + 1
          } catch (e) {
            mixed.error = String(e)
          } finally {
            running = false
          }
        }, period)
      }
      mixed.stop = () => {
        clearInterval(timer)
        timer = null
      }
      const refreshing = new Map()
      mixed.refresh = (i, auto = false, since = Date.now() - 15000) => {
        const id = rows[i]?.id
        if (!id) return Promise.resolve(false)
        if (refreshing.has(id)) return refreshing.get(id)
        const task = enqueue(async () => {
          if (rows[i]?.id !== id) return false
          const c = cols()[i]
          if (!c || !c.getClientRects().length || (auto && c.scrollTop > 1)) return false
          const before = mixed.state()
          // A native poll may already have advanced this column during the interval.
          if (auto && lastTop[i] && lastTop[i] !== before[i].top && updated[i] >= since) {
            // The local notification count may be cleared by the timeline reducer
            // after the official badge response. Reconcile after applying the rows.
            if (paths[i].startsWith('/notifications')) await mixed.badges()
            lastTop[i] = before[i].top
            mixed.log.push({ i, auto, before, after: before, polled: true })
            if (mixed.log.length > 40) mixed.log.shift()
            return true
          }
          await mixed.select(i)
          const siblings = rows.flatMap((row, j) =>
            j !== i && row?.id === id && cols()[j]?.scrollTop > 1 ? [j] : [],
          )
          const restore = siblings.length && mixed.preserve?.(siblings, true)
          let result
          try {
            result = await requestUpdate(i)
            await new Promise((r) => setTimeout(r, 1050))
            if (c.scrollTop <= 1) [...c.querySelectorAll('[role=button],button')].find(isNotice)?.click()
            if (paths[i].startsWith('/notifications')) await mixed.badges()
            await new Promise((r) => setTimeout(r, 250))
          } finally {
            if (restore) await restore()
          }
          const after = mixed.state()
          lastTop[i] = after[i].top
          mixed.log.push({ i, auto, before, after })
          if (mixed.log.length > 40) mixed.log.shift()
          return result
        }).finally(() => refreshing.delete(id))
        refreshing.set(id, task)
        return task
      }
      mixed.state = () =>
        cols().map((c, i) => {
          const a = c.querySelector('article')
          const id = chain(c)
            .map((f) => f.memoizedProps?.entry?.entryId)
            .find(Boolean)
          const link = a?.querySelector('a[href*="/status/"] time')?.closest('a')?.pathname
          const top = rows[i].mod
            .selectEntries(store.getState())
            .find((e) => e.entryId.startsWith('cursor-top-'))?.entryId
          return {
            id: id ?? link ?? a?.innerText.split('·')[0],
            top,
            y: c.scrollTop,
            count: c.querySelectorAll('article').length,
          }
        })
    },
  })
})()
