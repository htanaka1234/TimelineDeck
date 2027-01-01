// A small stand-in for X's client. It has only the parts that the shared page looks up in the official one.
import * as react from 'react'
import { createRoot } from 'react-dom/client'

const React = { ...react }
const h = (...args) => React.createElement(...args)
const Router = React.createContext(null)
const Viewport = React.createContext(null)
class Box {
  constructor(node) {
    this.node = node
  }
  getRect2D() {}
  scrollToBottom() {}
  addScrollListener() {}
}

const stats = (window.stats = { loads: {}, pills: 0, layers: 0, frames: 0 })
const timelines = {}
const listeners = new Set()
const state = { session: { user_id: '1' }, badgeCount: {} }
const store = {
  getState: () => state,
  subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  dispatch: (action) => (typeof action === 'function' ? action() : action),
}
const changed = () => listeners.forEach((fn) => fn())
const modules = {}
function timeline(id, empty) {
  if (modules[id]) return modules[id]
  const load = () => async () => {
    stats.loads[id] = (stats.loads[id] ?? 0) + 1
    await new Promise((resolve) => setTimeout(resolve, 100))
    timelines[id] = empty ? [] : Array.from({ length: 20 }, (_, i) => ({ entryId: 'tweet-' + (20 - i) }))
    changed()
  }
  const mod = { timelineId: id, fetchInitial: load, fetchBottom: load, selectEntries: () => timelines[id] ?? [] }
  for (let i = 0; i < 10; i++) mod['action' + i] = () => {}
  return (modules[id] = mod)
}
const search = (q, mode) => timeline('gql-search-' + q + '-' + mode, q.startsWith('empty'))

const history = {
  location: { pathname: location.pathname, search: location.search },
  watchers: new Set(),
  go(method, path) {
    window.history[method + 'State'](null, '', path)
    history.location = { pathname: location.pathname, search: location.search }
    history.watchers.forEach((fn) => fn())
  },
  push: (path) => history.go('push', path),
  replace: (path) => history.go('replace', path),
  listen(fn) {
    history.watchers.add(fn)
    return () => history.watchers.delete(fn)
  },
}

window.__history = history

const Entry = ({ entry }) =>
  h(
    'article',
    { 'data-testid': 'tweet', style: { height: 300 } },
    h('a', { href: '/u/status/' + entry.entryId.slice(6) }, h('time', null, 'now')),
  )
const Posts = ({ cacheKey, list }) =>
  h('div', { 'data-key': cacheKey }, ...list.map((entry) => h(Entry, { key: entry.entryId, entry })))
const Pull = ({ children }) => children
function Timeline({ module }) {
  // The official component is found by this text: { history: ... }
  const list = React.useSyncExternalStore(store.subscribe, () => timelines[module.timelineId])
  const [pill, show] = React.useState(false)
  React.useEffect(() => {
    if (!list) store.dispatch(module.fetchInitial())
  }, [module])
  if (!list) return h('div', { role: 'progressbar' })
  if (!list.length) return h('div', { 'data-testid': 'emptyState' }, 'No results')
  return h(
    Pull,
    { onRefresh: () => show('pull_to_refresh') },
    pill && h('div', { role: 'button', onClick: () => (stats.pills++, show(false)) }, 'Show 3 posts'),
    h(Posts, { cacheKey: module.timelineId, list }),
  )
}
Timeline.toString = () => 'function Timeline({ module }) { return { history: module } }'

function Screen() {
  const { location } = React.useContext(Router)
  return location.pathname.includes('/status/') ? h('main', null, 'Post') : h(TimelineScreen, { location })
}
function TimelineScreen({ location }) {
  const params = new URLSearchParams(location.search)
  const module = location.pathname.startsWith('/i/lists/')
    ? timeline('listTweets-GraphQL-' + location.pathname.split('/').pop() + '-x')
    : search(params.get('q'), params.get('f') ?? 'top')
  const viewport = React.useMemo(() => ({ viewport: new Box(document.documentElement) }), [])
  return h('main', null, h(Viewport, { value: viewport }, h(Timeline, { key: module.timelineId, module })))
}
class Layout extends React.Component {
  render() {
    const sideNavSupport = this.props.children
    return h('div', { ref: this.props.onAppRootRef }, sideNavSupport)
  }
}
// The official client waits frame by frame for its root element whenever a layer changes.
let appRoot
const setAppRoot = (el) => (appRoot = el)
const layersChanged = (window.layersChanged = () => {
  if (appRoot) return stats.layers++
  stats.frames++
  requestAnimationFrame(layersChanged)
})
function App() {
  const [, update] = React.useState(0)
  React.useEffect(() => history.listen(() => update((n) => n + 1)), [])
  const value = React.useMemo(() => ({ history, location: history.location }), [history.location])
  return h(Router, { value }, h(Layout, { history, onAppRootRef: setAppRoot }, h(Screen)))
}
const Provider = ({ children }) => children

const named = (text, value) => Object.assign(value, { toString: () => text })
const exports = {
  react: React,
  viewport: { Box },
  badge: {
    fetch: named('FETCH_BADGE_COUNT', () => async () => {}),
    count: named('ntab_unread_count localNtab', () => 0),
  },
  search: {
    make: named('FETCH_SEARCH_GRAPHQL_TIMELINE', ({ query, searchMode }) => search(query, searchMode)),
  },
}
const webpack = (id) => exports[id]
webpack.m = Object.fromEntries(
  Object.entries({
    react:
      'react.transitional.element useLayoutEffect useState createElement useMemo useReducer Children= createElement=',
    viewport: 'getRect2D scrollToBottom getBoundingClientRect clientHeight scrollTop',
    badge: 'rweb/badgeCount/REMOTE_COUNTS_RECEIVED',
    search: 'FETCH_SEARCH_GRAPHQL_TIMELINE fetchSearchGraphQL',
  }).map(([id, text]) => [id, named(text, () => {})]),
)
window.webpackChunkx = []
window.webpackChunkx.push = ([, , run]) => run(webpack)
createRoot(document.getElementById('react-root')).render(h(Provider, { store }, h(App)))
