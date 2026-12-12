import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ChevronDown,
  CloudOff,
  ExternalLink,
  Feather,
  Keyboard,
  LogIn,
  Minimize2,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Timer,
  Trash2,
} from 'lucide-react'
import {
  atBase,
  columnUrl,
  composeUrl,
  defaults,
  demo,
  hasPageHeader,
  id,
  isHandle,
  keyAction,
  makeColumn,
  move,
  queryUrl,
  register,
  savedSearch,
  shortcut,
  xUrl,
  type Boot,
  type Column,
  type Mount,
  type Profile,
  type Signal,
  type State,
} from './model'
import { Badge, English, Help, IconButton, kinds, Modal, Profiles, titleOf } from './controls'
import { AddColumn, Decks, DemoCompose, EditColumn, Setup } from './dialogs'
import { DemoDetail, DemoFeed, Lightbox, samplePosts, type Interact, type Post } from './demo'
import { Settings } from './settings'
import { StorageForm } from './storage-form'

type Panel =
  | { mode: 'login' | 'setup'; profile: Profile }
  | { mode: 'compose'; profile: string; reply?: Post }
  | { mode: 'search'; profile: string; url: string; prior?: boolean }
  | { mode: 'edit'; column: string }
  | { mode: 'settings'; page: number }
  | { mode: 'picture'; src: string }
  | { mode: 'detail'; post: string }
  | { mode: 'add' | 'decks' | 'help' }
type Page = Partial<Record<'auto' | 'error' | 'loading' | 'location' | 'hard', string>>
const empty: Page = {}
const account = (s: State, key: string) => s.profiles.find((p) => p.id === key) || s.profiles[0] || demo
const composerProfile = (s: State) => (s.prefs.reset ? s.primary : s.last || s.primary)
const pagePath = (url?: string) => (url ? new URL(url).pathname.replace(/\/$/, '') : '')

function useWebViews(
  state: State,
  panel: Panel | null,
  en: boolean,
  expanded: string,
  rail: React.RefObject<HTMLElement | null>,
  surface: React.RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    function rect(key: string) {
      const r = document.getElementById('web-' + key)?.getBoundingClientRect()
      return r && r.width > 0 && r.height > 0
        ? { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }
        : null
    }
    function sync() {
      const mounts: Mount[] = []
      if (state.profiles.length)
        for (const deck of state.decks)
          for (const c of deck.columns) {
            const active = !panel && deck.id === state.active && (!expanded || expanded === c.id)
            mounts.push({
              key: c.id,
              profile: c.profile,
              url: columnUrl(c, account(state, c.profile)),
              display: c,
              mode: 'column',
              box: active ? rect(c.id) : null,
            })
          }
      if (panel?.mode === 'login')
        mounts.push({
          key: 'login',
          profile: panel.profile.id,
          url: 'https://x.com/i/flow/login',
          mode: 'login',
          display: defaults,
          box: rect('login'),
        })
      if (panel?.mode === 'search' && panel.url && state.profiles.length)
        mounts.push({
          key: 'search',
          profile: panel.profile,
          url: panel.url,
          mode: 'search',
          display: defaults,
          box: rect('search'),
        })
      if (
        state.profiles.length &&
        (panel?.mode === 'compose' || (state.prefs.warm && !state.prefs.outsideCompose))
      ) {
        const profile = panel?.mode === 'compose' ? panel.profile : composerProfile(state)
        mounts.push({
          key: 'compose',
          profile,
          url: composeUrl,
          mode: 'compose',
          display: defaults,
          box: panel?.mode === 'compose' ? rect('compose') : null,
        })
      }
      window.deck.sync({
        mounts,
        left: expanded ? 0 : rail.current?.offsetWidth || 0,
        busy: !!panel,
        prefs: state.prefs,
        en,
      })
    }
    const node = surface.current!
    const observer = new ResizeObserver(sync)
    observer.observe(node)
    document.querySelectorAll('.web').forEach((el) => observer.observe(el))
    node.addEventListener('scroll', sync)
    window.addEventListener('resize', sync)
    const frame = requestAnimationFrame(sync)
    sync()
    return () => {
      cancelAnimationFrame(frame)
      node.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
      observer.disconnect()
    }
  }, [state, panel, en, expanded])
}

function App({ boot }: { boot: Boot }) {
  const { info } = boot
  const [state, setState] = useState(boot.state)
  const [systemDark, setDark] = useState(info.dark)
  const [panel, setPanel] = useState<Panel | null>(null)
  const [pages, setPages] = useState<Record<string, Page>>({})
  const [posts, setPosts] = useState(samplePosts)
  const [focus, setFocus] = useState('')
  const [expanded, setExpanded] = useState('')
  const [selected, select] = useState<Record<string, string>>({})
  const [drag, setDrag] = useState('')
  const [over, setOver] = useState('')
  const [toast, setToast] = useState('')
  const [query, setQuery] = useState('')
  const [latest, setLatest] = useState(true)
  const [pending, setPending] = useState('')
  const rail = useRef<HTMLElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const toastTimer = useRef(0)
  const deck = state.decks.find((d) => d.id === state.active)!
  const { columns } = deck
  const index = Math.max(
    columns.findIndex((c) => c.id === focus),
    0,
  )
  const current = columns[index]
  const profile = account(state, current?.profile || state.primary)
  const offline = !state.profiles.length
  const { prefs } = state
  const loginHome = panel?.mode === 'login' && pagePath(pages.login?.location) === '/home'
  useEffect(() => {
    if (!loginHome || panel?.mode !== 'login') return
    const timer = setTimeout(() => setPanel({ mode: 'setup', profile: panel.profile }), 3500)
    return () => clearTimeout(timer)
  }, [loginHome, panel])
  const en = prefs.language === 'en' || (prefs.language === 'system' && info.english)
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemDark)
  const t = (ja: string, english: string) => (en ? english : ja)
  const title = (c: Column) => titleOf(c, en)
  const notify = useCallback((message: string) => {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 3200)
  }, [])
  const setPage = (key: string, change: Page) =>
    setPages((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }))
  const page = (key: string) => pages[key] || empty
  const command = window.deck.command
  useWebViews(state, panel, en, expanded, rail, surface)
  useEffect(() => {
    document.documentElement.lang = en ? 'en' : 'ja'
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  }, [dark, en])
  useEffect(() => {
    if (boot.warning)
      notify(t('設定を復元できませんでした。バックアップ ', 'Could not restore settings. Backup ') + boot.warning)
  }, [])
  useEffect(() => {
    const error = () => notify(t('設定を保存できませんでした', 'Could not save settings'))
    if (state !== boot.state)
      window.deck.save(state).then((ok) => {
        if (!ok) error()
      }, error)
  }, [state])
  useLayoutEffect(() => {
    if (pending) {
      go(pending)
      setPending('')
    }
  }, [pending, columns])
  const update = (fn: (columns: Column[]) => Column[]) =>
    setState((s) => ({
      ...s,
      decks: s.decks.map((d) => (d.id === s.active ? { ...d, columns: fn(d.columns) } : d)),
    }))
  const getElement = (key: string) => document.getElementById('col-' + key)
  const feed = (key: string) => document.getElementById('feed-' + key)
  function go(key: string, keyboard = false) {
    if (!key) return
    setFocus(key)
    getElement(key)?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
    if (keyboard) {
      if (offline) feed(key)?.focus({ preventScroll: true })
      else command(key, 'focus')
    }
  }
  function close() {
    if (panel?.mode === 'login' || panel?.mode === 'setup')
      void window.deck
        .tools('cancel-login')
        .catch(() => notify(t('ログイン情報を消去できませんでした', 'Could not clear login data')))
    setPanel(null)
  }
  function login() {
    setPage('login', { error: '', loading: '1', location: '' })
    setPanel({
      mode: 'login',
      profile: {
        id: id(),
        name: '',
        handle: '',
        badge: '',
        color: ['#268de6', '#8258c9', '#058373', '#de526c'][state.profiles.length % 4],
      },
    })
  }
  function compose(reply?: Post) {
    if (!offline && prefs.outsideCompose) {
      void window.deck.link(composeUrl)
      return
    }
    setPage('compose', { error: '', location: '' })
    setPanel({ mode: 'compose', profile: offline ? demo.id : composerProfile(state), reply })
  }
  function search(text = '', prior = false, url = '', who = profile.id) {
    const q = url ? new URL(url).searchParams.get('q') || text : text
    const isLatest = url ? new URL(url).searchParams.get('f') === 'live' : true
    setQuery(q)
    setLatest(isLatest)
    setPage('search', { location: '', error: '' })
    setPanel({ mode: 'search', profile: who, url: url || (q ? xUrl(q) || queryUrl(q, true) : ''), prior })
  }
  function add(column: Column, remember = true) {
    setState((s) => ({
      ...s,
      decks: s.decks.map((d) => (d.id === s.active ? { ...d, columns: [...d.columns, column] } : d)),
      searches: remember ? savedSearch(column.url, s.searches) : s.searches,
    }))
    setExpanded('')
    setPanel(null)
    setPending(column.id)
  }
  function addLink(url: string, who = profile, remember = true) {
    if (!xUrl(url)) {
      notify(t('X の URL を指定してください', 'Enter a valid X link'))
      return
    }
    add(makeColumn(who, 'url', prefs.defaults, xUrl(url)), remember)
  }
  async function drop(e: React.DragEvent) {
    e.preventDefault()
    if (drag || panel) return
    const files = [...e.dataTransfer.files].filter((f) => f.name.toLowerCase().endsWith('.url') && f.size <= 65536)
    if (files.length) for (const f of files) addLink(shortcut(await f.text()))
    else addLink(shortcut(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')))
  }
  function shift(key: string, to: number) {
    const from = columns.findIndex((c) => c.id === key)
    if (to < 0 || to >= columns.length || from < 0) return
    update((cols) => move(cols, from, to))
    setPending(key)
  }
  function reload(key: string) {
    if (!offline) {
      command(key, 'reload')
      return
    }
    feed(key)?.scrollTo({ top: 0, behavior: 'smooth' })
    setPage(key, { loading: '1' })
    setTimeout(() => setPage(key, { loading: '0' }), 580)
  }
  const actions: Interact = {
    overlay: prefs.overlay,
    prior: prefs.prior ? (q) => search(q, true) : undefined,
    react: (p, a) =>
      setPosts((posts) => posts.map((item) => (item.id === p.id ? { ...item, [a]: !item[a] } : item))),
    reply: (p) => compose(p),
    zoom: (src) => setPanel({ mode: 'picture', src }),
    search: (q) => search(q),
    detail: (p) => setPanel({ mode: 'detail', post: p.id }),
    copy: async (p) => {
      try {
        await navigator.clipboard.writeText(p.body)
        notify(t('本文をコピーしました', 'Text copied'))
      } catch {
        notify(t('コピーできませんでした', 'Copy failed'))
      }
    },
  }
  function keyboard(action: string, key = current?.id) {
    if (action === 'escape') {
      if (panel) close()
      else if (expanded) {
        command(expanded, 'escape')
        setExpanded('')
      }
      return
    }
    if (panel) {
      if (panel.mode === 'compose' && !offline) {
        if (action === 'nextProfile' || action === 'previousProfile') {
          const i = state.profiles.findIndex((p) => p.id === panel.profile)
          const next =
            state.profiles[
              (i + (action === 'nextProfile' ? 1 : -1) + state.profiles.length) % state.profiles.length
            ]
          setPanel({ ...panel, profile: next.id })
        } else if (action === 'submit') command('compose', 'submit')
      }
      return
    }
    if (action === 'compose') {
      compose()
      return
    }
    if (action === 'help') {
      setPanel({ mode: 'help' })
      return
    }
    if (action === 'search' || (action === 'find' && !selected[key])) {
      search()
      return
    }
    if (!columns.length) return
    if (action === 'reload') {
      reload(key)
      return
    }
    const idx = Math.max(
      0,
      columns.findIndex((c) => c.id === key),
    )
    if (action === 'left' || action === 'right' || /^[1-9]$/.test(action)) {
      const to = action === 'left' ? idx - 1 : action === 'right' ? idx + 1 : Number(action) - 1
      if (columns[to]) {
        setExpanded('')
        go(columns[to].id, true)
      }
    } else if (action === 'moveRight' || action === 'moveLeft') shift(key, idx + (action === 'moveRight' ? 1 : -1))
    else if (!offline) command(key, action)
    else if (action === 'top' || action === 'bottom')
      feed(key)?.scrollTo({ top: action === 'top' ? 0 : 1e6, behavior: 'smooth' })
    else if (action === 'next' || action === 'previous') {
      const elements = Array.from(feed(key)?.querySelectorAll<HTMLElement>('[data-post]') || [])
      const old = elements.findIndex((el) => el.dataset.post === selected[key])
      const el = elements[old === -1 ? 0 : old + (action === 'next' ? 1 : -1)]
      if (el) {
        select({ ...selected, [key]: el.dataset.post! })
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }
    } else {
      const p = posts.find((p) => p.id === selected[key])
      if (p && (action === 'like' || action === 'find' || action === 'repost' || action === 'bookmark'))
        actions.react(p, action === 'find' ? 'like' : action)
    }
  }
  function signal({ key, type, value = '', profile: who }: Signal) {
    if (type === 'theme') setDark(value === 'dark')
    else if (type === 'clearFailed') notify(t('ログイン情報を消去できませんでした', 'Could not clear login data'))
    else if (type === 'identity') {
      if (!isHandle(value)) return
      if (panel?.mode === 'login' && panel.profile.id === who) {
        setPanel({
          mode: 'setup',
          profile: { ...panel.profile, name: '@' + value, handle: value, badge: value.slice(0, 1).toUpperCase() },
        })
      } else if (state.profiles.some((p) => p.id === who && p.handle !== value)) {
        setState((s) => ({ ...s, profiles: s.profiles.map((p) => (p.id === who ? { ...p, handle: value } : p)) }))
      }
    } else if (type === 'key') keyboard(value, key)
    else if (type === 'focus' && columns.some((c) => c.id === key)) setFocus(key)
    else if (type === 'wheel') surface.current?.scrollBy({ left: +value })
    else if (type === 'expand') setExpanded(value === '1' ? key : '')
    else if (type === 'close' && panel?.mode === 'compose' && panel.profile === who) {
      setState((s) => ({ ...s, last: s.prefs.reset ? s.primary : who! }))
      setPanel(null)
    } else if (type === 'drop') addLink(value, account(state, who!))
    else if (type === 'prior') search('', true, value, who)
    else if (['auto', 'hard', 'location', 'loading', 'error'].includes(type)) {
      if (type === 'location' && prefs.zoomImage && key !== 'compose' && key !== 'search') {
        if (/\/status\/\d+\/photo\/\d+/.test(value)) setExpanded(key)
        else if (expanded === key) setExpanded('')
      }
      setPage(key, { [type]: value })
    }
  }
  const signals = useRef(signal)
  signals.current = signal
  useEffect(() => window.deck.onSignal((e) => signals.current(e)), [])
  useEffect(() => {
    function listener(e: KeyboardEvent) {
      const edit = !!(
        e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.closest('input,textarea,select'))
      )
      const key = keyAction(e, edit)
      if (
        !key ||
        (panel && key !== 'escape' && panel.mode !== 'compose') ||
        (offline && panel?.mode === 'compose' && key === 'submit')
      )
        return
      e.preventDefault()
      keyboard(key)
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  })
  function guest(key: string) {
    const p = page(key)
    return (
      <div className="web" id={'web-' + key}>
        {p.error ? (
          <div className="empty">
            <CloudOff size={32} />
            <b>{t('X に接続できません', 'Could not connect to X')}</b>
            <small>{p.error}</small>
            <button className="secondary" onClick={() => command(key, 'reload')}>
              {t('再試行', 'Retry')}
            </button>
          </div>
        ) : (
          <div className="spinner" aria-label={t('読み込み中', 'Loading')} />
        )}
      </div>
    )
  }
  function renderPanel() {
    if (!panel) return null
    switch (panel.mode) {
      case 'add':
        return <AddColumn state={state} close={close} current={profile} add={add} />
      case 'decks':
        return (
          <Decks
            state={state}
            close={close}
            save={(decks, active) => {
              setState({ ...state, decks, active })
              setExpanded('')
              setFocus('')
              surface.current?.scrollTo({ left: 0 })
              close()
            }}
          />
        )
      case 'edit': {
        const c = columns.find((c) => c.id === panel.column)
        return c ? (
          <EditColumn
            column={{ ...c, url: columnUrl(c, account(state, c.profile)) }}
            profiles={state.profiles}
            current={page(c.id).location}
            close={close}
            position={columns.indexOf(c)}
            count={columns.length}
            save={(v) => {
              update((cols) => cols.map((o) => (o.id === v.id ? v : o)))
              close()
              setPending(v.id)
            }}
            remove={() => {
              update((cols) => cols.filter((o) => o.id !== c.id))
              setExpanded('')
              close()
            }}
            shift={(delta) => shift(c.id, columns.indexOf(c) + delta)}
          />
        ) : null
      }
      case 'settings':
        return (
          <Settings
            state={state}
            setState={setState}
            close={close}
            login={login}
            first={panel.page}
            info={info}
            notify={notify}
          />
        )
      case 'help':
        return <Help close={close} />
      case 'picture':
        return <Lightbox src={panel.src} download={prefs.download} close={close} />
      case 'detail':
        return <DemoDetail post={posts.find((p) => p.id === panel.post)!} actions={actions} close={close} />
      case 'login':
        return (
          <Modal
            title={t('X にログイン', 'Sign in to X')}
            className="native"
            close={close}
            footer={
              <>
                <span className="grow">https://x.com</span>
                <button className="secondary" onClick={() => command('login', 'reload')}>
                  {t('再読み込み', 'Reload')}
                </button>
              </>
            }
          >
            {guest('login')}
          </Modal>
        )
      case 'setup':
        return (
          <Setup
            profile={panel.profile}
            initial={prefs.defaults}
            close={close}
            done={(p, d) => {
              const s = register(state, p, d)
              setState(s)
              setPanel(null)
              setPending(s.decks.find((o) => o.id === s.active)!.columns.at(-1)!.id)
            }}
          />
        )
      case 'compose':
        return offline ? (
          <DemoCompose
            reply={panel.reply}
            close={close}
            send={(body, image) => {
              const post: Post = {
                id: id(),
                name: demo.name,
                avatar: 'user',
                handle: demo.handle,
                minutes: 0,
                stats: [0, 0, 0],
                body,
                image,
              }
              setPosts([post, ...posts])
              close()
              const home = columns.find((c) => c.kind === 'home')
              if (home) {
                go(home.id)
                feed(home.id)?.scrollTo({ top: 0 })
              } else add(makeColumn(demo, 'home', prefs.defaults))
              notify(t('デモのホームに追加しました', 'Added to demo home'))
            }}
          />
        ) : (
          <Modal
            title={t('新規ポスト', 'New post')}
            className="native"
            close={close}
            footer={
              <>
                <Profiles
                  items={state.profiles}
                  value={panel.profile}
                  change={(profile) => setPanel({ ...panel, profile })}
                />
                <div className="grow" />
                <button className="secondary" onClick={close}>
                  {t('キャンセル', 'Cancel')}
                </button>
                <button className="primary" onClick={() => command('compose', 'submit')}>
                  {t('ポストする', 'Post')}
                </button>
              </>
            }
          >
            {guest('compose')}
          </Modal>
        )
      case 'search': {
        const url = panel.url
        const displayUrl = page('search').location || url
        const changed = () => setPanel({ ...panel, url: '' })
        return (
          <Modal
            title={t('検索', 'Search')}
            className={url ? 'native search-modal' : 'search-modal'}
            close={close}
            footer={
              url ? (
                <>
                  <Profiles
                    items={state.profiles}
                    value={panel.profile}
                    change={(profile) => setPanel({ ...panel, profile })}
                  />
                  <div className="grow" />
                  <button
                    className="primary"
                    onClick={() => addLink(displayUrl, account(state, panel.profile), !panel.prior)}
                  >
                    <Plus size={16} />
                    {t('カラムに追加', 'Add as column')}
                  </button>
                </>
              ) : null
            }
          >
            <form
              className="search-form row"
              onSubmit={(e) => {
                e.preventDefault()
                if (!query.trim()) return
                setPage('search', { location: '', error: '' })
                setPanel({ ...panel, url: xUrl(query) || queryUrl(query, latest) })
              }}
            >
              <input
                autoFocus
                value={query}
                placeholder={t('キーワード、@ユーザー名、X の URL', 'Keywords, @user, X link')}
                onChange={(e) => {
                  setQuery(e.target.value)
                  if (url) changed()
                }}
              />
              <select
                aria-label={t('並び順', 'Order')}
                value={latest ? 'live' : 'top'}
                onChange={(e) => {
                  setLatest(e.target.value === 'live')
                  if (url) {
                    setPage('search', { location: '' })
                    setPanel({ ...panel, url: xUrl(query) || queryUrl(query, e.target.value === 'live') })
                  }
                }}
              >
                <option value="live">{t('最新', 'Latest')}</option>
                <option value="top">{t('話題', 'Top')}</option>
              </select>
              <button className="primary" disabled={!query.trim()}>
                <Search size={17} />
                {t('検索', 'Search')}
              </button>
            </form>
            {url ? (
              offline ? (
                <div className="demo-results">
                  <DemoFeed
                    column={makeColumn(demo, 'url', defaults, url)}
                    posts={posts}
                    actions={actions}
                    login={login}
                  />
                </div>
              ) : (
                guest('search')
              )
            ) : (
              <div className="suggestions">
                <h3>{t('保存済み検索', 'Saved searches')}</h3>
                {!state.searches.length && (
                  <p className="hint">
                    {t(
                      '検索結果をカラムに追加すると、検索条件がここに残ります。',
                      'Searches appear here when you add them to a deck.',
                    )}
                  </p>
                )}
                {state.searches
                  .filter((u) => !query || new URL(u).searchParams.get('q')?.includes(query))
                  .map((u) => (
                    <div className="line" key={u}>
                      <button className="link" onClick={() => search('', false, u, panel.profile)}>
                        <Search size={16} />
                        {new URL(u).searchParams.get('q')}
                      </button>
                      <IconButton
                        icon={Trash2}
                        label={t('削除', 'Delete')}
                        onClick={() => setState({ ...state, searches: state.searches.filter((s) => s !== u) })}
                      />
                    </div>
                  ))}
              </div>
            )}
          </Modal>
        )
      }
    }
  }
  function demoHeading(c: Column) {
    if (c.kind === 'home') return t('タイムライン', 'Timeline')
    if (c.kind === 'notifications') return t('すべての通知', 'All notifications')
    if (c.kind === 'bookmarks') return t('保存したポスト', 'Saved posts')
    if (c.kind === 'search')
      return new URL(c.url).searchParams.get('f') === 'live' ? t('最新', 'Latest') : t('話題', 'Top')
    return kinds[c.kind][en ? 2 : 1]
  }
  function columnView(c: Column, i: number) {
    const Icon = kinds[c.kind][0],
      p = page(c.id)
    const active = current?.id === c.id,
      enlarged = expanded === c.id
    const currentUrl = p.location || columnUrl(c, account(state, c.profile))
    const away = !atBase(currentUrl, columnUrl(c, account(state, c.profile)))
    const status = offline || !prefs.auto ? 'off' : p.auto || 'away'
    const statusLabel: Record<string, string> = {
      running: t('自動更新中', 'Auto refresh on'),
      edit: t('編集中のため停止', 'Paused while editing'),
      scroll: t('先頭に戻ると再開', 'Return to top to resume'),
      busy: t('操作中のため停止', 'Paused while busy'),
      away: t('ホーム以外を表示中', 'Away from home'),
      off: t('自動更新オフ', 'Auto refresh off'),
    }
    return (
      <section
        key={c.id}
        id={'col-' + c.id}
        className={[
          'column',
          active ? 'active' : '',
          over === c.id ? 'drop-here' : '',
          enlarged ? 'expanded' : '',
        ].join(' ')}
        style={!enlarged ? { flex: c.width ? '0 0 ' + c.width + 'px' : '1 0 var(--column-width)' } : undefined}
        onMouseDown={() => setFocus(c.id)}
        onDragOver={(e) => {
          if (drag) {
            e.preventDefault()
            setOver(c.id)
          }
        }}
        onDrop={(e) => {
          if (drag) {
            e.preventDefault()
            e.stopPropagation()
            shift(drag, i)
            setOver('')
            setDrag('')
          }
        }}
      >
        <header
          className="col-head"
          draggable={!expanded}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-deck', c.id)
            e.dataTransfer.effectAllowed = 'move'
            setDrag(c.id)
          }}
          onDragEnd={() => {
            setDrag('')
            setOver('')
          }}
          onClick={() => go(c.id)}
          onDoubleClick={(e) => {
            if (!(e.target as Element).closest('button')) reload(c.id)
          }}
        >
          {away ? (
            <IconButton icon={ArrowLeft} label={t('戻る', 'Back')} onClick={() => command(c.id, 'back')} />
          ) : (
            <Icon className="kind-icon" size={20} />
          )}
          <button
            className="col-title"
            title={title(c) + ' · Ctrl+' + (i + 1)}
            onClick={() => {
              if (away) command(c.id, 'base')
            }}
          >
            {title(c)}
          </button>
          {c.kind === 'home' && !offline && <span className={'dot ' + status} title={statusLabel[status]} />}
          {state.profiles.length > 1 && <Badge profile={account(state, c.profile)} />}
          <div className="head-actions">
            {p.hard && (
              <span
                className="row"
                title={
                  p.hard === 'paused'
                    ? t('再読み込みを一時停止', 'Reload paused')
                    : t('再読み込みまで残り ', 'Reload in ') +
                      Math.floor(+p.hard / 60) +
                      ':' +
                      String(+p.hard % 60).padStart(2, '0')
                }
              >
                <Timer size={15} />
              </span>
            )}
            {enlarged && (
              <IconButton
                icon={Minimize2}
                label={t('元に戻す', 'Restore')}
                onClick={() => {
                  command(c.id, 'escape')
                  setExpanded('')
                }}
              />
            )}
            {!offline && away && (
              <IconButton
                icon={ExternalLink}
                label={t('外部で開く', 'Open externally')}
                size={16}
                onClick={() => window.deck.link(currentUrl)}
              />
            )}
            <IconButton
              className={p.loading === '1' ? 'spin' : ''}
              icon={RefreshCw}
              size={16}
              label={t('再読み込み', 'Reload')}
              onClick={() => reload(c.id)}
            />
            <IconButton
              icon={SlidersHorizontal}
              size={17}
              label={t('カラム設定', 'Column settings')}
              onClick={() => setPanel({ mode: 'edit', column: c.id })}
            />
          </div>
        </header>
        {offline ? (
          <div className="demo-column">
            {c.sidebar && (
              <nav className="demo-sidebar" aria-label={t('X のサイドバー', 'X sidebar')}>
                {(['home', 'notifications', 'bookmarks'] as const).map((kind) => (
                  <IconButton
                    key={kind}
                    icon={kinds[kind][0]}
                    label={kinds[kind][en ? 2 : 1]}
                    aria-current={c.kind === kind ? 'page' : undefined}
                    onClick={() => {
                      const target = columns.find((col) => col.kind === kind)
                      if (target) go(target.id, true)
                      else add(makeColumn(demo, kind, prefs.defaults))
                    }}
                  />
                ))}
              </nav>
            )}
            <div className="feed" tabIndex={0} id={'feed-' + c.id} onWheel={() => setFocus(c.id)}>
              {c.header && hasPageHeader(c.kind) && (
                <header className="demo-page-header">
                  <strong>{demoHeading(c)}</strong>
                  <span>@{demo.handle}</span>
                </header>
              )}
              {c.composer && c.kind === 'home' && (
                <button className="inline-compose" onClick={() => compose()}>
                  {t('いまどうしてる？', 'What’s happening?')}
                </button>
              )}
              <DemoFeed column={c} actions={actions} posts={posts} selected={selected[c.id]} login={login} />
            </div>
          </div>
        ) : (
          guest(c.id)
        )}
      </section>
    )
  }
  const addTitle = t('カラムを追加', 'Add column')
  const addPanel = () => setPanel({ mode: 'add' })
  return (
    <English.Provider value={en}>
      <div className={'app ' + (info.win ? 'windows' : '')} onDragOver={(e) => e.preventDefault()} onDrop={drop}>
        <aside ref={rail}>
          <button className="logo" title="My TweetDeck" onClick={() => setPanel({ mode: 'decks' })}>
            <img src="mark-64.png" width="32" alt="My TweetDeck" />
          </button>
          <IconButton
            className="write"
            size={23}
            icon={Feather}
            label={t('新規ポスト', 'Compose') + ' · Ctrl+N'}
            onClick={() => compose()}
          />
          <div className="rail-sep" />
          <div className="rail-nav">
            {columns.map((c, i) => {
              const Icon = kinds[c.kind][0]
              return (
                <IconButton
                  key={c.id}
                  icon={Icon}
                  size={22}
                  label={title(c) + (i < 9 ? ' · Ctrl+' + (i + 1) : '')}
                  className={current?.id === c.id ? 'on' : ''}
                  onClick={() => {
                    if (current?.id === c.id) keyboard('top')
                    go(c.id, true)
                  }}
                />
              )
            })}
          </div>
          <IconButton icon={Plus} size={23} label={addTitle} onClick={addPanel} />
          <div className="grow" />
          <IconButton
            icon={Keyboard}
            size={21}
            label={t('ショートカット', 'Shortcuts')}
            onClick={() => setPanel({ mode: 'help' })}
          />
          <IconButton
            icon={SettingsIcon}
            size={22}
            label={t('設定', 'Settings')}
            onClick={() => setPanel({ mode: 'settings', page: 0 })}
          />
          <button
            className="account"
            aria-label={t('アカウント', 'Accounts')}
            title={t('アカウント', 'Accounts')}
            onClick={() => setPanel({ mode: 'settings', page: 2 })}
          >
            <Badge profile={profile} />
          </button>
        </aside>
        <div className="topbar">
          <button className="deck-select" onClick={() => setPanel({ mode: 'decks' })}>
            <span>{deck.title || t('メインデッキ', 'Main deck')}</span>
            <ChevronDown size={16} />
          </button>
          {offline && (
            <span className="demo-flag" title={t('ローカルのサンプル投稿です', 'Local sample posts')}>
              {t('デモ', 'Demo')}
            </span>
          )}
          <button className="searchbox" onClick={() => search()}>
            <Search size={17} />
            <span>{t('X を検索', 'Search X')}</span>
            <kbd>Ctrl K</kbd>
          </button>
          <div className="grow" />
          <button
            className={offline ? 'add-button secondary' : 'add-button primary'}
            aria-label={addTitle}
            title={addTitle}
            onClick={addPanel}
          >
            <Plus size={18} />
            <span>{addTitle}</span>
          </button>
          {offline ? (
            <button className="primary login" onClick={login}>
              <LogIn size={17} />
              {t('X にログイン', 'Sign in to X')}
            </button>
          ) : (
            <IconButton
              icon={RefreshCw}
              label={t('全カラムを更新', 'Reload all')}
              onClick={() => columns.forEach((c) => reload(c.id))}
            />
          )}
        </div>
        <main
          ref={surface}
          className="surface"
          onWheel={(e) => {
            if (e.shiftKey || !(e.target as Element).closest('.feed,.web'))
              surface.current?.scrollBy({ left: e.deltaY })
          }}
        >
          {columns.map(columnView)}
          {!columns.length && (
            <div className="empty">
              <img src="mark-64.png" width={44} alt="" />
              <h2>{t('最初のカラムを追加', 'Add your first column')}</h2>
              <p>{t('X の URL をここにドロップしても追加できます。', 'You can also drop an X link here.')}</p>
              <button className="primary" onClick={addPanel}>
                <Plus size={17} />
                {addTitle}
              </button>
            </div>
          )}
        </main>
        {renderPanel()}
        {toast &&
          createPortal(
            <div className="toast" role="status">
              {toast}
            </div>,
            panel?.mode === 'settings'
              ? document.querySelector('dialog.settings') || document.body
              : document.body,
          )}
      </div>
    </English.Provider>
  )
}
const root = createRoot(document.getElementById('root')!)
window.deck
  .boot()
  .then((boot) => {
    if (!boot.info.setup) return root.render(<App boot={boot} />)
    const en = boot.state.prefs.language === 'en' || (boot.state.prefs.language === 'system' && boot.info.english)
    document.documentElement.lang = en ? 'en' : 'ja'
    document.documentElement.dataset.theme = boot.info.dark ? 'dark' : 'light'
    root.render(
      <English.Provider value={en}>
        <main className="setup-window">
          <header className="row">
            <img width={40} src="mark-64.png" alt="" />
            <div>
              <small>My TweetDeck</small>
              <h2>{en ? 'Storage and restore' : '保存先と設定の復元'}</h2>
            </div>
          </header>
          <StorageForm info={boot.info} cancel={() => window.close()} />
        </main>
      </English.Provider>,
    )
  })
  .catch((err) => root.render(<div role="alert">{String(err)}</div>))
