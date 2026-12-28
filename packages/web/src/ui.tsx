import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleCheck,
  CircleMinus,
  CloudOff,
  Columns3,
  ExternalLink,
  Feather,
  Maximize2,
  Layers,
  AppWindow,
  BringToFront,
  Power,
  LogIn,
  Minus,
  Minimize2,
  Pause,
  Play,
  PictureInPicture2,
  Pin,
  PinOff,
  Rows3,
  Plus,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  SlidersHorizontal,
  Square,
  Copy,
  Trash2,
  X,
} from 'lucide-react'
import {
  atBase,
  incrementalTimeline,
  columnDisplay,
  columnUrl,
  composeUrl,
  defaults,
  demo,
  hasPageHeader,
  id,
  isHandle,
  listId,
  makeColumn,
  makeWebTile,
  queryUrl,
  savedSearch,
  savedSearchLimit,
  searchesFor,
  shortcut,
  snoozedTopicsOf,
  tileDefaults,
  xUrl,
  type Boot,
  type Column,
  type Deck,
  type Snapshot,
  type Mount,
  type Signal,
  type State,
  type WebNavigation,
} from '@timelinedeck/core/model'
import {
  AccountMenu,
  Badge,
  UiContext,
  IconButton,
  kinds,
  Modal,
  type ProfileDestination,
  Profiles,
  RateBars,
  titleOf,
} from './controls'
import { AddColumn, AuthMethods, DemoCompose, EditColumn, Setup } from './dialogs'
import { DemoDetail, DemoFeed, Lightbox, type Interact, type Post } from './demo'
import { Settings } from './settings'
import {
  ariaShortcuts,
  browserCommand,
  comboLabel,
  keyAction,
  shortcutHint,
  shortcutKeys,
  type Shortcuts,
} from '@timelinedeck/core/shortcuts'
import { siteFontFamily } from '@timelinedeck/dom/site-font'
import { StorageForm } from './storage-form'
import { overlayScrollbar } from '@timelinedeck/dom/scrollbar'
import { nearHeadButton } from '@timelinedeck/core/timeline-heads'
import { timelineHeads } from '@timelinedeck/dom/timeline-heads'
import { menuGroups, menuText, type DeckMenuAction, type MenuItem } from '@timelinedeck/core/menus'
import { keyOf, settingsPages, type Panel } from '@timelinedeck/core/panels'
import {
  applyChange,
  deckOptions,
  effectiveLinkPriority,
  nextLinkPriority,
  type Change,
} from '@timelinedeck/core/workspace'

import type { RefreshTimer } from '@timelinedeck/core/refresh'
import { stacks, fixed, dragPair, type Drop } from '@timelinedeck/core/tiles'
import { resizeFrom } from '@timelinedeck/dom/column-resize'
import { timelineSources, type TimelineSource, type TimelinePost } from '@timelinedeck/core/shared-timeline'
import { Countdown, sameCountdown, setCountdown } from './countdown'
import { savedListNames, saveListName } from './list-names'
import { SharedTimeline } from './shared-timeline'
import { WebTile } from './web-tile'
import { useAddons } from './web-addons'

type Page = Partial<Record<'auto' | 'error' | 'loading' | 'location', string>> & {
  reloadFailure?: string
  lastLoaded?: number
  web?: WebNavigation
  still?: string
  timer?: RefreshTimer
  methods?: string[]
  list?: { id: string; name: string }
}
type Insertion = Drop & { edge?: 'left' | 'right' }
const empty: Page = {}
const account = (s: State, key: string) => s.profiles.find((p) => p.id === key) || s.profiles[0] || demo
const pagePath = (url?: string) => (url ? new URL(url).pathname.replace(/\/$/, '') : '')
// Only the tooltips of the demo's jump buttons read this.
let demoShortcuts: Shortcuts | undefined
const demoHeads = new WeakMap<HTMLElement, ReturnType<typeof timelineHeads>>()
function feedScrollbar(el: HTMLDivElement | null) {
  if (!el) return
  const scrollbar = overlayScrollbar(el)
  if (!el.classList.contains('feed')) return scrollbar.dispose
  const nav = timelineHeads({
    feed: el,
    enabled: () => true,
    en: () => document.documentElement.lang === 'en',
    shortcuts: () => demoShortcuts,
  })
  demoHeads.set(el, nav)
  const observer = new MutationObserver(nav.refresh)
  observer.observe(el, { childList: true, subtree: true })
  el.addEventListener('load', nav.refresh, true)
  // Measure after all columns have mounted, before the first paint.
  const frame = requestAnimationFrame(nav.refresh)
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    el.removeEventListener('load', nav.refresh, true)
    demoHeads.delete(el)
    nav.dispose()
    scrollbar.dispose()
  }
}

// Switching between Chromium surfaces can emit pointerleave without the
// pointer moving out of the newly exposed control.
function pointerOver(e: React.PointerEvent, selector: string) {
  return document.elementFromPoint(e.clientX, e.clientY)?.closest(selector)
}

function overSearchText(input: HTMLInputElement, x: number) {
  if (!input.value) return false
  const context = document.createElement('canvas').getContext('2d')!
  context.font = getComputedStyle(input).font
  return x - input.getBoundingClientRect().left + input.scrollLeft < context.measureText(input.value).width
}

function useWebViews(
  state: State,
  sources: Map<string, TimelineSource>,
  panel: Panel | undefined,
  en: boolean,
  expanded: string,
  results: Column | null,
  overlays: {
    preview: boolean
    titlesVisible: boolean
    drag: string
    scrolling: boolean
    insertion: Drop | null
    numbers: boolean
    message: boolean
  },
  rail: React.RefObject<HTMLElement | null>,
  surface: React.RefObject<HTMLDivElement | null>,
) {
  const { preview, titlesVisible, drag, scrolling, insertion, numbers, message } = overlays
  useLayoutEffect(() => {
    if (panel && !['login', 'setup', 'search', 'compose', 'detail'].includes(panel.mode)) {
      // An inline panel replaces the deck in the same native window.
      if (!window.deck.capabilities.desktop)
        window.deck.sync({ deck: state.active, mounts: [], numbers: false, top: 0, left: 0, en })
      return
    }
    function bounds(el: Element) {
      const r = el.getBoundingClientRect()
      const x = Math.round(r.left),
        y = Math.round(r.top)
      // Adjacent columns must round the shared edge to the same device-independent pixel.
      return { x, y, width: Math.round(r.right) - x, height: Math.round(r.bottom) - y }
    }
    function rect(key: string) {
      const el = document.getElementById('web-' + key)
      if (!el) return null
      const box = bounds(el)
      const cutout = el.querySelector('.web-clip')
      const clip = cutout ? bounds(cutout) : undefined
      if (clip && !expanded) {
        const viewport = bounds(node)
        const bottom = Math.min(clip.y + clip.height, viewport.y + viewport.height)
        clip.y = Math.max(clip.y, viewport.y)
        clip.height = Math.max(0, bottom - clip.y)
      }
      if (clip && results && !expanded)
        clip.width = Math.min(clip.width, Math.round(node.getBoundingClientRect().right) - clip.x)
      // Native views cover the renderer. Let a message show above the tiles it overlaps.
      const notice = clip && document.querySelector('.app > .toast')
      if (clip && notice) {
        const shown = bounds(notice)
        const overlaps = shown.x < clip.x + clip.width && shown.x + shown.width > clip.x
        if (overlaps && shown.y < clip.y + clip.height) clip.height = Math.max(0, shown.y - 6 - clip.y)
      }
      return box.width && box.height ? { ...box, clip } : null
    }
    function sync() {
      node.toggleAttribute('data-fractional-scale', !Number.isInteger(window.devicePixelRatio))
      const mounts: Mount[] = []
      const tiles = state.decks.find((d) => d.id === state.active)!.columns
      if (!panel)
        for (const [i, c] of tiles.entries()) {
          const web = c.kind === 'web'
          if (web && !window.deck.capabilities.web) continue
          if (!web && !state.profiles.length) continue
          const source = sources.get(c.id)
          if (source && source.leader !== c.id) continue
          const display = columnDisplay(state, c)
          const active = !expanded || expanded === c.id
          mounts.push({
            key: c.id,
            resizeLeft: (c.stack ?? c.id) !== (tiles[0].stack ?? tiles[0].id),
            tileNumber: numbers && !expanded && !titlesVisible && !drag ? i + 1 : undefined,
            profile: c.profile,
            snoozedTopics: c.kind === 'home' ? snoozedTopicsOf(state, account(state, c.profile)) : undefined,
            url: columnUrl(c, account(state, c.profile)),
            sharedTimeline: source?.id,
            display: source ? { ...display, filter: undefined, wordIds: undefined, showReposts: true } : display,
            mode: web ? 'web' : 'column',
            expanded: expanded === c.id,
            box: active ? rect(c.id) : null,
            sharedTiles: source?.tiles.slice(1).map((key) => ({ key, box: active ? rect(key) : null })),
          })
        }
      if (!panel && results && state.profiles.some((p) => p.id === results.profile))
        mounts.push({
          key: 'quick',
          profile: results.profile,
          url: results.url,
          mode: 'search',
          display: defaults,
          box: !expanded ? rect('quick') : null,
        })
      if (panel) {
        if (panel.mode === 'login')
          mounts.push({
            key: 'login',
            profile: panel.profile.id,
            url: 'https://x.com/i/flow/login',
            mode: 'login',
            display: defaults,
            box: rect('login'),
          })
        if (panel.mode === 'search' && panel.url && state.profiles.some((p) => p.id === panel.profile))
          mounts.push({
            key: 'search',
            profile: panel.profile,
            url: panel.url,
            mode: 'search',
            display: defaults,
            box: rect('search'),
          })
        if (panel.mode === 'compose' && state.profiles.some((p) => p.id === panel.profile)) {
          mounts.push({
            key: 'compose',
            profile: panel.profile,
            url: composeUrl,
            mode: 'compose',
            display: defaults,
            box: rect('compose'),
          })
        }
      }
      // Native X views sit above the renderer, including when a column scrolls under the left edge.
      const boundary = rail.current || document.querySelector('.drawer-edge')
      const menu = rail.current?.querySelector('.drawer-deck')?.getBoundingClientRect()
      window.deck.sync({
        deck: state.active,
        menu: menu && { x: menu.left + 19, y: menu.top + 19 },
        mounts,
        numbers,
        top: Math.round(node.getBoundingClientRect().top),
        left: Math.ceil(boundary?.getBoundingClientRect().right || 0),
        en,
      })
    }
    const node = surface.current ?? document.getElementById('root')!
    const observer = new ResizeObserver(sync)
    observer.observe(node)
    document.querySelectorAll('.web,.web-clip').forEach((el) => observer.observe(el))
    const scrolled = (e: Event) => {
      if (e.target === node || (e.target as Element).classList?.contains('tile-stack')) sync()
    }
    node.addEventListener('scroll', scrolled, true)
    window.addEventListener('resize', sync)
    // Clip native views as soon as controls appear, even if no resize is delivered.
    const frame = requestAnimationFrame(sync)
    sync()
    return () => {
      cancelAnimationFrame(frame)
      node.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('resize', sync)
      observer.disconnect()
    }
  }, [
    state,
    sources,
    panel,
    en,
    expanded,
    results,
    preview,
    titlesVisible,
    drag,
    scrolling,
    insertion,
    numbers,
    message,
  ])
}
function App({ boot }: { boot: Boot }) {
  const [limits, setLimits] = useState(boot.limits)
  const { info } = boot
  const [{ state: committed, open, frontDeck, topmost }, setSnapshot] = useState<Snapshot>(boot)
  // Keep controlled inputs and drag feedback responsive while an IPC write is
  // outstanding. Only replay idempotent edits, on top of newer peer snapshots.
  const [edits, setEdits] = useState<{ deck: string; action: Change }[]>([])
  const state = React.useMemo(
    () =>
      edits.reduce((s, edit) => (edit.deck === s.active ? applyChange(s, edit.deck, edit.action) : s), committed),
    [committed, edits],
  )
  const [panel, show] = useState(boot.panel)
  const loginPanel = panel?.mode === 'login' ? panel : undefined
  const [systemDark, setDark] = useState(info.dark)
  const deck = state.decks.find((d) => d.id === state.active)!
  const { items: addons } = useAddons(!panel && deck.columns.some((c) => c.kind === 'web'))
  const { pinSidebar: pinned, narrowSidebar: preferNarrow, alwaysOnTop } = deckOptions(deck)
  const [avatars, setAvatars] = useState(boot.avatars)
  const [browsers, setBrowsers] = useState(info.browsers)
  const [update, setUpdate] = useState('')
  const updateReady = update.split(' ')[0] === 'ready'
  useLayoutEffect(() => {
    if (!info.feed) return
    const { help, desktop } = window.deck.capabilities
    let pending = true
    const unsubscribe = window.deck.onSignal((event) => {
      if (event.type !== 'updates') return
      pending = false
      setUpdate(event.value ?? '')
    })
    const status = help ? help('update-status') : desktop?.tools('update-status')
    status?.then(
      (value) => {
        if (pending && value) setUpdate(value)
      },
      () => {},
    )
    return () => {
      pending = false
      unsubscribe()
    }
  }, [info.feed])
  const [posts, setPosts] = useState(boot.demoPosts ?? [])
  const [pages, setPages] = useState<Record<string, Page>>({})
  const [focus, setFocus] = useState('')
  const [expanded, setExpanded] = useState('')
  const sidebar = pinned || preferNarrow
  const [preview, setPreview] = useState(false)
  const drawerTimer = useRef(0)
  const overDrawerEdge = useRef(false)
  // Set when the window saw the pointer leave. Cleared by the next real move inside.
  const drawerLeft = useRef(false)
  // The last position from a window that reports it. Empty where only the DOM is available.
  const nativeSidebar = useRef('')
  function keepDrawer() {
    window.clearTimeout(drawerTimer.current)
  }
  function hideDrawerLater() {
    keepDrawer()
    if (overDrawerEdge.current) return
    drawerTimer.current = window.setTimeout(() => setPreview(false), 320)
  }
  function enterDrawer(e: React.PointerEvent) {
    keepDrawer()
    // The pointer can cross and leave between two position checks. If the
    // window never sees it inside, no leave will follow from there either.
    if (nativeSidebar.current === 'leave' && e.pointerType === 'mouse') hideDrawerLater()
  }
  useEffect(() => keepDrawer, [state.active])
  const narrow = preferNarrow && !preview
  const [navigation, setNavigation] = useState<'columns' | 'close' | 'add' | 'decks'>('columns')
  const closingTiles = navigation === 'close'
  const showingTiles = navigation === 'columns' || closingTiles
  const drawer = sidebar || preview
  useEffect(() => {
    if (!drawer || narrow || (closingTiles && !deck.columns.length)) setNavigation('columns')
  }, [drawer, narrow, closingTiles, deck.columns.length])
  useLayoutEffect(() => {
    const snapshot = window.deck.onSnapshot(setSnapshot)
    const updates = window.deck.onPanel((next) => {
      if (next.mode === 'login' && !next.choose && !next.prompted) setPage('login', { location: '' })
      show(next)
      if (next.mode === 'search' && next.query !== undefined) {
        setQuery(next.query)
        setLatest(next.latest ?? true)
        setPage('search', { location: '', error: '' })
      }
    })
    const demo = window.deck.capabilities.demo?.onPosts(setPosts)
    return () => {
      snapshot()
      updates()
      demo?.()
    }
  }, [])
  async function change(action: Change) {
    const edit = { deck: state.active, action }
    const immediate =
      [
        'preferences',
        'profile',
        'window',
        'move-column',
        'place-tile',
        'resize-tiles',
        'reset-widths',
        'equalize',
        'primary',
        'default-profile',
      ].includes(action.type) ||
      (action.type === 'edit-column' && action.patch.width !== undefined)
    if (immediate) setEdits((queue) => [...queue, edit])
    const ok = await window.deck.change(state.active, action).catch(() => false)
    if (immediate) setEdits((queue) => queue.filter((item) => item !== edit))
    if (!ok) notify(t('設定を保存できませんでした', 'Could not save settings'))
    else if (action.type === 'saved-search' && action.previous && !action.url) {
      const { profile, previous: url } = action
      const restoreAt = searchesFor(state, profile).indexOf(url)
      if (restoreAt >= 0) {
        notify(t('保存済み検索を削除しました', 'Deleted saved search'), (send) => {
          void send({ type: 'saved-search', profile, url, restoreAt })
        })
      }
    }
    return ok
  }
  function setPanel(next: Panel) {
    if (!panel) setPreview(false)
    void window.deck.panel(next)
  }
  const closePanel = () => {
    if (window.deck.capabilities.desktop) return void window.deck.capabilities.desktop.tools('close-window')
    window.deck.capabilities.closePanel?.()
    if (!boot.panel) show(undefined)
  }
  const unsaved = useRef<(() => boolean) | undefined>(undefined)
  // A field saves when it loses the focus. Let that finish before asking about unsaved changes.
  function dismissPanel() {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    window.setTimeout(() => {
      if (!unsaved.current?.()) closePanel()
    })
  }
  function setSidebar(pinSidebar: boolean) {
    void change({ type: 'window', patch: { pinSidebar } })
  }
  function toggleSidebar() {
    if (preferNarrow) return setPreview(!preview)
    setPreview(false)
    setSidebar(!pinned)
  }
  const [revealed, setRevealed] = useState(true)
  const [postMenuOpen, setPostMenuOpen] = useState(false)
  const [maximized, setMaximized] = useState(!!boot.maximized)
  const [fullscreen, setFullscreen] = useState(!!boot.fullscreen)
  const [idle, setIdle] = useState(boot.idle)
  const hideTimer = useRef(0)
  const overToolbar = useRef(false)
  const [selected, select] = useState<Record<string, string>>({})
  const [titleState, setTitleState] = useState<'hidden' | 'waiting' | 'ready'>('hidden')
  const titlesVisible = titleState !== 'hidden'
  useEffect(() => {
    if (titleState !== 'waiting') return
    const timer = window.setTimeout(() => {
      setTitleState((current) => (current === 'waiting' ? 'ready' : current))
    }, 500)
    return () => window.clearTimeout(timer)
  }, [titleState])
  const waiting = useRef<{ key: string; x: number; timer: number } | null>(null)
  function cancelReveal(key?: string) {
    if (!waiting.current || (key !== undefined && key !== waiting.current.key)) return
    clearTimeout(waiting.current.timer)
    waiting.current = null
  }
  const [drag, setDrag] = useState('')
  const resizeStart = useRef<{ right: string; id: string; width: number } | null>(null)
  const [sizing, setSizing] = useState<{ id: string; width: number }>()
  const [insertion, setInsertion] = useState<Insertion | null>(null)
  const [incoming, setIncoming] = useState(false)
  const outside = useRef(false)
  const [numbers, setNumbers] = useState(false)
  const [guarded, setGuarded] = useState(false)
  const [resized, setResized] = useState<Column[]>()
  const [grab, setGrab] = useState<{
    key: string
    x: number
    y: number
    pointer: number
    fromRail: boolean
  } | null>(null)
  const dragged = useRef(false)
  type Undo = (send: typeof change) => void
  const [toast, setToast] = useState<{ text: string; undo?: Undo }>()
  const composeButton = useRef<HTMLButtonElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const caption = useRef<{ id: number; x: number; y: number } | 'dragged' | null>(null)
  const [quickText, setQuickText] = useState('')
  const [results, setResults] = useState<Column | null>(null)
  const [query, setQuery] = useState(panel?.mode === 'search' ? (panel.query ?? '') : '')
  const [latest, setLatest] = useState(panel?.mode === 'search' ? (panel.latest ?? true) : true)
  const [pending, setPending] = useState('')
  const rail = useRef<HTMLElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const scrollX = useRef<ReturnType<typeof overlayScrollbar> | null>(null)
  const [scrolling, setScrolling] = useState(false)
  useLayoutEffect(() => {
    if (!surface.current || getComputedStyle(surface.current).scrollbarWidth !== 'none') return
    const bar = overlayScrollbar(surface.current, true, setScrolling)
    scrollX.current = bar
    return () => bar.dispose()
  }, [])
  const toastTimer = useRef(0)
  const { columns } = deck
  const groups = stacks(columns)
  const groupOf = (id: string) => groups.find((g) => g.some((t) => t.id === id))!
  const insertionGroup = insertion && groupOf(insertion.target)
  function railMarker(tile: Column) {
    if (!insertion) return
    if (insertion.edge) return insertionGroup?.includes(tile) ? insertion.edge : undefined
    if (insertion.target === tile.id)
      return insertion.side === 'below' || insertion.side === 'after' ? 'after' : 'before'
  }
  useLayoutEffect(() => scrollX.current?.refresh(), [columns])
  const index = Math.max(
    columns.findIndex((c) => c.id === focus),
    0,
  )
  const current = columns[index]
  const offline = !state.profiles.length
  const { prefs } = state
  demoShortcuts = prefs.shortcuts
  const [originals, setOriginals] = useState(new Set<string>())
  const sources = React.useMemo(
    () => (!panel ? timelineSources(state, columns, originals) : new Map<string, TimelineSource>()),
    [state, columns, originals, panel],
  )
  const [timelines, setTimelines] = useState(new Map<string, TimelinePost[]>())
  useEffect(() => {
    if (!prefs.sharedTimeline && originals.size) setOriginals(new Set())
    const active = new Set(Array.from(sources.values(), (source) => source.id))
    setTimelines((prev) => (prev.size ? new Map([...prev].filter(([id]) => active.has(id))) : prev))
  }, [sources])
  function original(ids: string[]) {
    setOriginals((prev) => new Set([...prev, ...ids]))
  }
  const siteStyle = { fontFamily: siteFontFamily(prefs) }
  const profile = account(state, deck.primary)
  const postingAccount = prefs.reset ? profile.id : deck.lastPoster || profile.id
  const toolbarLocked = maximized || fullscreen
  const nativeCaption = window.deck.capabilities.caption
  const windowAction = nativeCaption ?? window.deck.capabilities.desktop?.tools
  const dragCaption = nativeCaption ?? (info.clientCaption ? windowAction : undefined)
  const toolbarPinned = toolbarLocked || !!prefs.pinToolbar
  const toolbar = toolbarPinned || postMenuOpen || revealed || !columns.length
  const hideLater = useCallback((delay = 160) => {
    overToolbar.current = false
    window.clearTimeout(hideTimer.current)
    const search = searchInput.current
    const grace = search && document.activeElement === search ? (search.value ? 4200 : 900) : 0
    hideTimer.current = window.setTimeout(
      () => {
        if (!composing.current) setRevealed(false)
      },
      Math.max(grace, delay),
    )
  }, [])
  const holdToolbar = useCallback(() => {
    setRevealed(true)
    window.clearTimeout(hideTimer.current)
  }, [])
  function hoverToolbar() {
    cancelReveal()
    overToolbar.current = true
    holdToolbar()
  }
  function waitForColumnTitle(key: string, x: number) {
    // Ignore small movements while aiming at the top of a column.
    const pending = waiting.current
    if (pending?.key === key && Math.abs(pending.x - x) <= 6) return
    cancelReveal()
    const timer = window.setTimeout(() => {
      waiting.current = null
      setTitleState('waiting')
    }, 500)
    waiting.current = { key, x, timer }
  }
  function pointAtToolbar(e: React.PointerEvent) {
    if (e.buttons || e.pointerType === 'touch' || drag || scrollX.current?.dragging) return
    if (!overToolbar.current) window.deck.capabilities.watchCaptionExit?.(e.currentTarget.clientHeight)
    hoverToolbar()
  }
  const reveal = useCallback(() => {
    holdToolbar()
    if (!overToolbar.current) hideLater(3200)
  }, [holdToolbar, hideLater])
  useEffect(() => {
    reveal()
    return () => window.clearTimeout(hideTimer.current)
  }, [reveal])
  const loginHome = loginPanel?.mode === 'login' && pagePath(pages.login?.location) === '/home'
  useEffect(() => {
    if (!loginHome || loginPanel?.mode !== 'login') return
    const timer = setTimeout(() => setPanel({ mode: 'setup', profile: loginPanel.profile }), 3500)
    return () => clearTimeout(timer)
  }, [loginHome, loginPanel])
  const en = prefs.language === 'en' || (prefs.language === 'system' && info.english)
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && systemDark)
  const t = (ja: string, english: string) => (en ? english : ja)
  const onTop = topmost ?? alwaysOnTop
  const topMismatch = onTop !== deckOptions(committed.decks.find((d) => d.id === committed.active)!).alwaysOnTop
  const onTopLabel = topMismatch
    ? t('常に手前に表示（反映できませんでした・クリックで解除）', 'Always on top (not applied · click to undo)')
    : t('常に手前に表示', 'Always on top')
  const title = (c: Column) => {
    const p = pages[c.id]
    const id = listId(p?.location || '') || (c.kind === 'lists' && listId(c.url))
    if (id && !c.title)
      return p?.list?.id === id ? p.list.name : (savedListNames()[id] ?? t('リスト ', 'List ') + id)
    return titleOf(c, en)
  }
  const notify = useCallback((text: string, undo?: Undo) => {
    setToast({ text, undo })
    clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(undefined), undo ? 8000 : 3200)
  }, [])
  useEffect(() => {
    if (updateReady && !boot.panel && !toast?.undo)
      notify(
        t(
          'アプリの更新準備ができました。サイドバーの「アプリの更新」から更新できます。',
          'Update ready. Open “App update” in the sidebar to install.',
        ),
      )
  }, [updateReady])
  useEffect(() => {
    if (topMismatch && !panel)
      notify(t('ウィンドウの最前面設定を反映できませんでした', 'Could not apply the always-on-top setting'))
  }, [topMismatch])
  // A tile can be closed here, in its settings window or from a menu. Offer to undo all of them in the deck.
  const shownDeck = useRef(deck)
  useEffect(() => {
    const before = shownDeck.current
    shownDeck.current = deck
    if (panel || before.id !== deck.id || before.columns === deck.columns) return
    const kept = new Set(state.decks.flatMap((d) => d.columns.map((c) => c.id)))
    const closed = before.columns.filter((c) => !kept.has(c.id))
    const [tile] = closed
    // Removing an account also removes its tiles, and those cannot come back.
    if (
      closed.length !== 1 ||
      (state.profiles.length > 0 && tile.kind !== 'web' && !state.profiles.some((p) => p.id === tile.profile))
    )
      return
    notify(t(`「${title(tile)}」を閉じました`, `Closed “${title(tile)}”`), () => {
      void change({ type: 'restore-column', id: tile.id, before: before.columns })
    })
  }, [deck, state, panel])
  const setPage = (key: string, change: Page) =>
    setPages((prev) => ({ ...prev, [key]: { ...prev[key], ...change } }))
  const page = (key: string) => pages[key] || empty
  function supported(c: Column) {
    return c.kind === 'web' ? !!window.deck.capabilities.web : !offline || !!window.deck.capabilities.demo
  }
  function command(key: string, action: string) {
    const column = columns.find((c) => c.id === key)
    const source = sources.get(key)
    if (source) {
      if (action === 'reload') window.deck.command(source.id, action)
      else if (action === 'top' || action === 'bottom') feed(key)?.scrollTo({ top: action === 'top' ? 0 : 1e7 })
      else if (action === 'focus') feed(key)?.focus({ preventScroll: true })
      else if (action === 'wheel-focus') window.deck.command(key, action)
      return
    }
    if (!column || supported(column)) window.deck.command(key, action)
  }
  // Apply the restored preferences before measuring native tile bounds.
  useLayoutEffect(() => {
    document.documentElement.lang = en ? 'en' : 'ja'
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.style.setProperty('--post-size', prefs.fontSize ? prefs.fontSize + 'px' : '')
  }, [dark, en, prefs.fontSize])
  useWebViews(
    state,
    sources,
    panel,
    en,
    expanded,
    results,
    { preview, titlesVisible, drag, scrolling, insertion, numbers, message: !!toast },
    rail,
    surface,
  )
  useEffect(() => {
    function dismiss() {
      cancelReveal()
      setTitleState('hidden')
    }
    dismiss()
    function cancelInteraction() {
      dismiss()
      stopDrag()
      stopResize()
      setPreview(false)
      hideLater()
    }
    window.addEventListener('blur', cancelInteraction)
    return () => {
      window.removeEventListener('blur', cancelInteraction)
      cancelReveal()
    }
  }, [expanded, state.active, drag])
  useEffect(() => {
    stopResize()
  }, [expanded, state.active])
  useEffect(() => {
    setExpanded('')
    setNumbers(false)
    setFocus('')
    setResults(null)
    setNavigation('columns')
    setPreview(false)
    surface.current?.scrollTo({ left: 0 })
  }, [state.active])
  useEffect(() => {
    if (results && account(state, results.profile).id !== results.profile) setResults(null)
    if (panel?.mode === 'edit' && !columns.some((c) => c.id === panel.column)) closePanel()
    if (
      (panel?.mode === 'compose' || panel?.mode === 'search') &&
      account(state, panel.profile).id !== panel.profile
    )
      closePanel()
    if (expanded && !columns.some((c) => c.id === expanded)) setExpanded('')
  }, [state.profiles, results, panel, columns, expanded])
  useLayoutEffect(() => {
    document.title =
      (panel
        ? document.querySelector('h2')?.textContent || t('メディア', 'Media')
        : deck.title || t('メインデッキ', 'Main deck')) + ' · TimelineDeck'
  }, [deck.title, panel, en])
  useEffect(() => {
    if (boot.warning)
      notify(
        t(
          '設定を読み込めなかったため初期状態に戻しました。元のファイル: ',
          'Could not read settings and reset to defaults. Previous file: ',
        ) + boot.warning,
      )
  }, [])
  useLayoutEffect(() => {
    if (pending) {
      go(pending)
      setPending('')
    }
  }, [pending, columns])
  const getElement = (key: string) => document.getElementById('col-' + key)
  const feed = (key: string) => document.getElementById('feed-' + key)
  function go(key: string, keyboard = false) {
    if (!key) return
    setFocus(key)
    getElement(key)?.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
      behavior: keyboard ? 'instant' : 'smooth',
    })
    if (keyboard) {
      if (offline && !columns.some((c) => c.id === key && c.kind === 'web'))
        feed(key)?.focus({ preventScroll: true })
      else command(key, 'focus')
    }
  }
  useEffect(() => {
    if (boot.firstLogin) login()
  }, [boot])
  function login() {
    if (loginPanel) return setPanel(loginPanel)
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
    if (offline && !window.deck.capabilities.demo) return
    setPanel({ mode: 'compose', profile: postingAccount, deck: deck.id, primary: deck.primary, reply })
  }
  function search(text = '', prior = false, url = '', who = profile.id) {
    const q = url ? new URL(url).searchParams.get('q') || text : text
    const isLatest = url ? new URL(url).searchParams.get('f') === 'live' : true
    setPanel({
      mode: 'search',
      profile: who,
      url: url || (q ? xUrl(q) || queryUrl(q, true) : ''),
      prior,
      query: q,
      latest: isLatest,
    })
  }
  function quickSearch() {
    const q = quickText.trim()
    if (!q) return searchInput.current?.focus()
    const url = xUrl(q) || queryUrl(q, true)
    if (results?.profile === profile.id && results.url === url && !offline) command('quick', 'base')
    setPage('quick', { location: '', error: '' })
    setResults(makeColumn(profile, 'url', defaults, url))
    if (expanded) command(expanded, 'escape')
    setExpanded('')
    searchInput.current?.blur()
  }
  function searchOptions() {
    setPanel({ mode: 'search', profile: profile.id, url: '', query: quickText.trim() })
  }
  async function navigate(id: string, separate = false) {
    setNavigation('columns')
    if (!sidebar) setPreview(false)
    if (separate) await (window.deck.capabilities.openDeck ?? window.deck.capabilities.desktop?.openDeck)?.(id)
    else await window.deck.navigate(id)
    if (panel?.mode === 'settings') closePanel()
  }
  function selectAccount(id: string) {
    void change({ type: 'primary', id })
  }
  function add(column: Column, remember = column.kind !== 'web', below?: string) {
    return change({ type: 'add-column', column, remember, below })
  }
  function addLink(url: string, who = profile, remember = true) {
    if (!xUrl(url)) {
      notify(t('X の URL を指定してください', 'Enter a valid X link'))
      return
    }
    return add(makeColumn(who, 'url', prefs.defaults, xUrl(url)), remember)
  }
  async function drop(e: React.DragEvent) {
    e.preventDefault()
    if (drag) return
    const files = [...e.dataTransfer.files].filter((f) => f.name.toLowerCase().endsWith('.url') && f.size <= 65536)
    if (files.length) for (const f of files) addLink(shortcut(await f.text()))
    else addLink(shortcut(e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')))
  }
  function shift(key: string, to: number) {
    const from = columns.findIndex((c) => c.id === key)
    if (to < 0 || to >= columns.length || from < 0 || to === from) return
    void change({ type: 'move-column', id: key, to })
  }
  function openTileSettings(c: Column, confirmRemove = false) {
    setPanel({ mode: 'edit', column: c.id, current: page(c.id).location, ...dimensions(c), confirmRemove })
  }
  const lastTile = columns.length === 1 && state.decks.length > 1
  function closeTile(c: Column) {
    if (lastTile) openTileSettings(c, true)
    else void change({ type: 'remove-column', id: c.id, keepDeck: true })
  }
  // The interval that a stopped tile starts with.
  function resumeSeconds(c: Column) {
    const owner = state.profiles.find((p) => p.id === c.profile)
    return tileDefaults(prefs.defaults, owner).refreshSeconds || defaults.refreshSeconds
  }
  // Opens a new tile next to the one that a menu belongs to.
  async function addNear(column: Column, after: string) {
    const near = columns.some((c) => c.id === after) ? after : undefined
    if (await change({ type: 'add-column', column, after: near })) setPending(column.id)
  }
  function deckMenuAction(action: DeckMenuAction, source: string, who?: string) {
    const tile = columns.find((c) => c.id === source)
    const owner = account(state, who || tile?.profile || profile.id)
    if (action.type === 'block-word')
      setPanel({
        mode: 'settings',
        page: settingsPages.filters,
        addWord: 'blockedWords',
        word: action.text,
        tile: tile && tile.kind !== 'web' ? tile.id : undefined,
      })
    else if (action.type === 'search-tile')
      void addNear(makeColumn(owner, 'search', prefs.defaults, queryUrl(action.query, true)), source)
    else if (isHandle(action.handle))
      void addNear(makeColumn(owner, 'profile', prefs.defaults, 'https://x.com/' + action.handle), source)
  }
  async function showMenu(e: React.MouseEvent, ...groups: MenuItem<() => void>[][]) {
    const { menu } = window.deck.capabilities
    if (!menu || (e.target as Element).closest('input, textarea')) return
    e.preventDefault()
    e.stopPropagation()
    const runs: (() => void)[] = []
    const number = (items: MenuItem<() => void>[]): MenuItem<number>[] =>
      items.map(({ action, items, ...item }) => ({
        ...item,
        ...(items && { items: number(items) }),
        ...(action && { action: runs.push(action) }),
      }))
    const chosen = await menu.menu(number(menuGroups(...groups))).catch(() => null)
    if (chosen) runs[chosen - 1]?.()
  }
  function tileMenu(e: React.MouseEvent, c: Column) {
    const web = c.kind === 'web'
    const refreshes = !offline && c.kind !== 'notifications'
    const others = state.decks.filter((d) => d.id !== state.active)
    void showMenu(
      e,
      [
        ...(supported(c) ? [{ label: t('再読み込み', 'Reload'), action: () => reload(c.id) }] : []),
        ...(refreshes
          ? [
              c.refreshSeconds
                ? {
                    label: t('自動更新を停止', 'Stop auto refresh'),
                    action: () => void change({ type: 'edit-column', id: c.id, patch: { refreshSeconds: 0 } }),
                  }
                : {
                    label: t(
                      `自動更新を開始（${resumeSeconds(c)} 秒ごと）`,
                      `Auto refresh every ${resumeSeconds(c)} s`,
                    ),
                    action: () =>
                      void change({ type: 'edit-column', id: c.id, patch: { refreshSeconds: resumeSeconds(c) } }),
                  },
            ]
          : []),
      ],
      [
        { label: t('タイル設定…', 'Tile settings…'), action: () => openTileSettings(c) },
        {
          label: t('タイルを複製', 'Duplicate tile'),
          action: () => void addNear({ ...c, id: id(), wordIds: c.wordIds ?? (web ? undefined : []) }, c.id),
        },
        ...(others.length
          ? [
              {
                label: t('別のデッキへ移動', 'Move to deck'),
                items: others.map((d) => ({
                  label: menuText(d.title || t('メインデッキ', 'Main deck')),
                  action: () => void change({ type: 'move-to-deck', id: c.id, to: d.id }),
                })),
              },
            ]
          : []),
      ],
      [
        {
          label: t('タイルを閉じる', 'Close tile'),
          action: () => closeTile(c),
        },
      ],
    )
  }
  function deckMenu(e: React.MouseEvent, d: Deck) {
    const windows = !!(window.deck.capabilities.desktop || window.deck.capabilities.openDeck)
    const active = d.id === state.active
    void showMenu(
      e,
      [
        ...(windows && !active
          ? [
              {
                label: open.includes(d.id)
                  ? t('前面に表示', 'Bring to front')
                  : t('別ウィンドウで開く', 'Open in a new window'),
                action: () => void navigate(d.id, true),
              },
            ]
          : []),
        ...(windows && active
          ? [
              {
                label: onTopLabel,
                checked: onTop,
                action: () => void change({ type: 'window', patch: { alwaysOnTop: !alwaysOnTop } }),
              },
            ]
          : []),
      ],
      [
        {
          label: t('名前を変更…', 'Rename…'),
          action: () => setPanel({ mode: 'settings', page: settingsPages.decks, renameDeck: d.id }),
        },
        {
          label: t('デッキの管理…', 'Manage decks…'),
          action: () => setPanel({ mode: 'settings', page: settingsPages.decks }),
        },
      ],
    )
  }
  function dimensions(c: Column) {
    const height = (tile: Column) => getElement(tile.id)?.getBoundingClientRect().height ?? 0
    const pixels = Math.round(height(c))
    const total = groupOf(c.id).reduce((sum, t) => sum + (fixed(t) && t !== c ? 0 : height(t)), 0)
    return { pixels, share: total ? Math.round((1000 * height(c)) / total) / 10 : 100 }
  }
  function toggleHeight(c: Column) {
    const { pixels, share } = dimensions(c)
    if (pixels)
      void change({
        type: 'edit-column',
        id: c.id,
        patch: { height: fixed(c) ? { unit: '%', value: share } : { unit: 'px', value: pixels } },
      })
  }
  function resizeHeight(e: React.PointerEvent, group: Column[], row: number) {
    const pixels = group.map((t) => getElement(t.id)!.getBoundingClientRect().height)
    cancelReveal()
    resizeFrom(
      e.nativeEvent,
      (value) => {
        const [phase, amount] = value.split(':')
        const delta = Number(amount)
        const next = Math.abs(delta) >= 2 ? dragPair(group, pixels, row, delta) : undefined
        setResized(phase === 'move' ? next : undefined)
        if (phase === 'end' && next)
          void change({ type: 'resize-tiles', sizes: next.map((t) => ({ id: t.id, height: t.height! })) })
      },
      'y',
    )
  }
  function stopResize() {
    resizeStart.current = null
    setSizing(undefined)
  }
  function resizeColumn(right: string, value: string) {
    const left = groups[groups.indexOf(groupOf(right)) - 1]?.[0]
    if (!left || expanded || drag) return stopResize()
    if (value === 'start') {
      const target = document.getElementById('col-' + left.id)
      if (!target) return
      cancelReveal()
      resizeStart.current = { right, id: left.id, width: target.getBoundingClientRect().width }
      return
    }
    const from = resizeStart.current
    if (!from || from.right !== right || from.id !== left.id || value === 'cancel') return stopResize()
    const [phase, amount] = value.split(':')
    const delta = Number(amount)
    const width = Math.min(1600, Math.max(300, Math.round(from.width + delta)))
    const moved = Math.abs(delta) >= 2
    if (phase === 'move') {
      setSizing(moved ? { id: left.id, width } : undefined)
      return
    }
    if (moved && width !== left.width) void change({ type: 'edit-column', id: left.id, patch: { width } })
    stopResize()
  }
  function slotAt(x: number, y: number, fromRail: boolean, scroll = true): Insertion | null {
    if (!columns.length || expanded || !surface.current) return null
    const nav = fromRail && showingTiles && rail.current?.querySelector('.rail-nav')
    if (nav) {
      const box = nav.getBoundingClientRect()
      if (x >= box.left && x <= box.right) {
        if (y < box.top || y > box.bottom) return null
        if (scroll && y < box.top + 20) nav.scrollTop -= 16
        if (scroll && y > box.bottom - 20) nav.scrollTop += 16
        for (const row of nav.querySelectorAll<HTMLElement>('[data-column]')) {
          const r = row.getBoundingClientRect()
          const target = row.dataset.column!
          if (y < r.top && row.dataset.groupStart) return { target, side: 'before' }
          if (y > r.bottom) continue
          const group = groupOf(target)
          const first = group[0].id
          const last = group.at(-1)!.id
          // Give each internal seam a comfortable hit area on both sides.
          // Elsewhere, the two halves address the ends of the whole stack.
          if (target !== first && y <= r.top + 6) return { target, side: 'above' }
          if (target !== last && y >= r.bottom - 6) return { target, side: 'below' }
          return x < r.left + r.width / 2
            ? { target: first, side: 'above', edge: 'left' }
            : { target: last, side: 'below', edge: 'right' }
        }
        return { target: columns.at(-1)!.id, side: 'after' }
      }
    }
    const node = surface.current
    const area = node.getBoundingClientRect()
    if (x < area.left || x > area.right || y < area.top || y > area.bottom) return null
    if (scroll && x < area.left + 20) node.scrollLeft -= 16
    if (scroll && x > area.right - 20) node.scrollLeft += 16
    // Hit-test the whole column first. A stack of locked tiles can end
    // well above the bottom of the window, leaving a blank drop area.
    for (const stack of node.querySelectorAll<HTMLElement>('.tile-stack')) {
      const r = stack.getBoundingClientRect()
      if (x < r.left || x >= r.right) continue
      const target = stack.dataset.first!
      if (x < r.left + 18) return { target, side: 'before' }
      if (x >= r.right - 18) return { target, side: 'after' }
      for (const tile of stack.querySelectorAll<HTMLElement>('.column')) {
        const box = tile.getBoundingClientRect()
        if (y < box.bottom)
          return { target: tile.id.slice(4), side: y < box.top + box.height / 2 ? 'above' : 'below' }
      }
      return { target: stack.lastElementChild!.id.slice(4), side: 'below' }
    }
    const last = columns.at(-1)!
    return x >= getElement(last.id)!.getBoundingClientRect().right ? { target: last.id, side: 'after' } : null
  }
  useLayoutEffect(() => {
    if (panel) return
    let preview: { x: number; y: number; slot: Insertion | null } | undefined
    return window.deck.capabilities.tileDrag?.onTileDrag((point, finish) => {
      const slot =
        point &&
        (finish && preview?.x === point.x && preview.y === point.y
          ? preview.slot
          : slotAt(point.x, point.y, drawer, !finish))
      preview = point && !finish ? { ...point, slot } : undefined
      setIncoming(!!point && !finish && (!!slot || !columns.length))
      setInsertion((previous) => {
        if (finish || !slot) return null
        if (previous?.target === slot.target && previous.side === slot.side && previous.edge === slot.edge)
          return previous
        return slot
      })
      return slot && { target: slot.target, side: slot.side }
    })
  }, [panel, columns, drawer, expanded, navigation])
  function clearRemoteDrag() {
    if (outside.current) window.deck.capabilities.tileDrag?.dragTile(state.active, null)
    outside.current = false
  }
  function dragHandlers(column: Column, fromRail = false): React.HTMLAttributes<HTMLElement> {
    const key = column.id
    const beyond = (e: React.PointerEvent) =>
      e.clientX < 0 || e.clientY < 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight
    return {
      onPointerDown(e) {
        dragged.current = false
        if (
          expanded ||
          e.button !== 0 ||
          !e.isPrimary ||
          (e.target as Element).closest('button:not(.col-title, .rail-target)')
        )
          return
        const target = (e.target as Element).closest('.col-title, .rail-target') || e.currentTarget
        target.setPointerCapture(e.pointerId)
        setGrab({ key, x: e.clientX, y: e.clientY, pointer: e.pointerId, fromRail })
      },
      onPointerMove(e) {
        if (grab?.key !== key || grab.pointer !== e.pointerId || !e.buttons) return
        if (!dragged.current && Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < 5) return
        dragged.current = true
        setDrag(key)
        if (window.deck.capabilities.tileDrag && beyond(e)) {
          outside.current = true
          setInsertion(null)
          window.deck.capabilities.tileDrag?.dragTile(state.active, {
            tile: key,
            clientX: e.clientX,
            clientY: e.clientY,
            x: Math.round(e.screenX),
            y: Math.round(e.screenY),
          })
        } else {
          clearRemoteDrag()
          setInsertion(slotAt(e.clientX, e.clientY, fromRail))
        }
      },
      onPointerUp(e) {
        if (grab?.key !== key || grab.pointer !== e.pointerId) return
        if (dragged.current) {
          const { clientX, clientY, screenX, screenY } = e
          if (window.deck.capabilities.tileDrag && beyond(e)) {
            void window.deck.capabilities.tileDrag
              ?.dropTile(state.active, key, {
                clientX,
                clientY,
                x: Math.round(screenX),
                y: Math.round(screenY),
                title: title(column),
              })
              .catch(() => {
                notify(t('タイルを移動できませんでした', 'Could not move tile'))
              })
          } else {
            const slot = slotAt(clientX, clientY, fromRail)
            if (slot) void change({ type: 'place-tile', id: key, drop: { target: slot.target, side: slot.side } })
          }
          setTitleState('hidden')
          if (fromRail && !pointerOver(e, '.drawer-zone')) setPreview(false)
        }
        stopDrag()
      },
      onLostPointerCapture: stopDrag,
      onPointerCancel: stopDrag,
    }
  }
  useLayoutEffect(() => {
    if (!grab?.fromRail || !drag) return
    const source = document.getElementById('col-' + drag)
    const target = insertion && getElement(insertion.target)
    source?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
    target?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'instant' })
  }, [grab, drag, insertion])
  function stopDrag() {
    clearRemoteDrag()
    setIncoming(false)
    setGrab(null)
    setDrag('')
    setInsertion(null)
  }
  function edge(key: string, location: string) {
    // Repositioning X while scrolling can send delayed mouse moves. Only the
    // captured pointer can finish the scrollbar drag.
    if (expanded || drag || postMenuOpen || scrollX.current?.dragging) return
    const [where, position] = location.split(':')
    if (where === 'leave') return cancelReveal(key)
    if (overToolbar.current) hideLater()
    if (where !== 'bottom') scrollX.current?.leave()
    if (where === 'body' || where === 'bottom') {
      cancelReveal()
      setTitleState('hidden')
      if (where === 'bottom') scrollX.current?.show()
    } else if (where === 'title' && !titlesVisible) {
      waitForColumnTitle(key, Number(position))
    }
  }
  function reload(key: string) {
    const column = columns.find((c) => c.id === key)
    if (column && !supported(column)) return
    if (!offline || columns.some((c) => c.id === key && c.kind === 'web')) {
      command(key, 'reload')
      return
    }
    feed(key)?.scrollTo({ top: 0, behavior: 'instant' })
    setPage(key, { loading: '1' })
    setTimeout(() => setPage(key, { loading: '0' }), 580)
  }
  const actions: Interact = {
    widePostText: prefs.widePostText,
    overlay: prefs.mediaViewer,
    prior: prefs.prior ? (q) => search(q, true) : undefined,
    react: (p, action) => void window.deck.capabilities.demo?.demo(p, action),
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
  function keyboard(action: string, key = current?.id, panel?: Panel) {
    if (action === 'quit') return void windowAction?.('quit')
    if (action === 'escape') {
      if (resizeStart.current) return stopResize()
      if (grab) {
        stopDrag()
        return
      }
      if (panel) dismissPanel()
      else if (document.activeElement === searchInput.current) {
        searchInput.current?.blur()
        setResults(null)
      } else if (navigation !== 'columns') setNavigation('columns')
      else if (expanded) {
        command(expanded, 'escape')
        setExpanded('')
      } else if (results) setResults(null)
      else if (preview) setPreview(false)
      else if (pinned && !preferNarrow) setSidebar(false)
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
    if (action === 'sidebar' || action === 'toolbar') {
      if (action === 'sidebar') return toggleSidebar()
      reveal()
      requestAnimationFrame(() => composeButton.current?.focus())
      return
    }
    if (action === 'compose') {
      compose()
      return
    }
    if (action === 'help') {
      setPanel({ mode: 'settings', page: settingsPages.shortcuts })
      return
    }
    if (action === 'search' || action === 'find') {
      holdToolbar()
      requestAnimationFrame(() => {
        searchInput.current?.focus()
        searchInput.current?.select()
      })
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
    if (
      action === 'left' ||
      action === 'right' ||
      action === 'firstTile' ||
      action === 'lastTile' ||
      /^[1-9]$/.test(action)
    ) {
      const to =
        action === 'left'
          ? idx - 1
          : action === 'right'
            ? idx + 1
            : action === 'firstTile'
              ? 0
              : action === 'lastTile'
                ? columns.length - 1
                : Number(action) - 1
      if (columns[to]) {
        setExpanded('')
        go(columns[to].id, true)
      }
    } else if (action === 'moveRight' || action === 'moveLeft') shift(key, idx + (action === 'moveRight' ? 1 : -1))
    else if (!offline) command(key, action)
    else if (action === 'top' || action === 'newerHead' || action === 'olderHead') {
      const el = feed(key)
      if (el) demoHeads.get(el)?.jump(action)
    } else if (action === 'bottom') feed(key)?.scrollTo({ top: 1e6, behavior: 'smooth' })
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
      if (p && (action === 'like' || action === 'repost' || action === 'bookmark')) actions.react(p, action)
    }
  }
  function signal({ key, type, value = '', profile: who }: Signal) {
    if (type === 'timeline-posts') {
      if (Array.from(sources.values()).some((source) => source.id === key)) {
        const posts: TimelinePost[] = JSON.parse(value)
        setTimelines((prev) => new Map(prev).set(key, posts))
      }
      return
    }
    const target = panel && keyOf(panel) === key ? panel : undefined
    if (target?.mode === 'search' && who && target.profile !== who) return
    if (type === 'tile-numbers') return setNumbers(value === '1')
    if (type === 'guarded') return setGuarded(value === '1')
    if (type === 'reveal-column') {
      if (expanded) command(expanded, 'escape')
      setExpanded('')
      setPending(key)
      return
    }
    if (type === 'demo-post') {
      const home = columns.find((c) => c.kind === 'home')
      if (home) {
        go(home.id)
        feed(home.id)?.scrollTo({ top: 0, behavior: 'instant' })
      } else void add(makeColumn(demo, 'home', prefs.defaults))
      notify(t('デモのホームに追加しました', 'Added to demo home'))
      return
    }
    if (type === 'drawer-edge') {
      overDrawerEdge.current = value === 'enter'
      if (overDrawerEdge.current) {
        keepDrawer()
        if ((!sidebar || narrow) && !grab && !drag && !scrollX.current?.dragging) setPreview(true)
      } else if (!grab?.fromRail && !document.querySelector('.drawer-zone:hover')) hideDrawerLater()
      return
    }
    if (type === 'sidebar') {
      // :hover and pointerleave can be stale here. The window reports the real position.
      nativeSidebar.current = value
      if (value === 'enter') {
        keepDrawer()
        return
      }
      drawerLeft.current = true
      overDrawerEdge.current = false
      if (!grab?.fromRail) hideDrawerLater()
      return
    }
    if (type === 'caption') {
      if (value === 'leave') {
        if (overToolbar.current) hideLater()
      } else if (toolbar || (!drag && !scrollX.current?.dragging)) hoverToolbar()
    } else if (type === 'post-menu') {
      cancelReveal()
      setPostMenuOpen(value === '1')
    } else if (type === 'theme') setDark(value === 'dark')
    else if (type === 'browsers') setBrowsers(JSON.parse(value))
    else if (type === 'web-navigation') setPage(key, { web: JSON.parse(value) })
    else if (type === 'limits') setLimits(JSON.parse(value))
    else if (type === 'idle') setIdle(value === '1')
    else if (type === 'maximized') setMaximized(value === '1')
    else if (type === 'fullscreen') setFullscreen(value === '1')
    else if (type === 'reloadFailed') setPage(key, { reloadFailure: value || 'network' })
    else if (type === 'reloadSucceeded')
      setPage(key, { reloadFailure: undefined, lastLoaded: Number(value) || Date.now() })
    else if (type === 'clearFailed') notify(t('ログイン情報を消去できませんでした', 'Could not clear login data'))
    else if (type === 'auth-options' && target?.mode === 'login' && who === target.profile.id) {
      const methods = value.split(',').filter((v) => v && v !== 'prompt')
      setPage('login', { methods })
      if (value.startsWith('prompt,') && !target.prompted && methods.length)
        setPanel({ ...target, choose: true, prompted: true })
    } else if (type === 'avatar' && who) {
      const [handle, src] = value.split(' ')
      const id = who + '/' + handle
      setAvatars((old) => (old[id] === src ? old : { ...old, [id]: src }))
    } else if (type === 'identity') {
      if (!isHandle(value)) return
      if (target?.mode === 'login' && target.profile.id === who) {
        setPanel({
          mode: 'setup',
          profile: { ...target.profile, name: '@' + value, handle: value, badge: value.slice(0, 1).toUpperCase() },
        })
      } else if (state.profiles.some((p) => p.id === who && p.handle !== value)) {
        void change({ type: 'profile', id: who!, patch: { handle: value } })
      }
    } else if (type === 'key')
      keyboard(
        value,
        ['top', 'reload', 'newerHead', 'olderHead', 'left', 'right', 'moveLeft', 'moveRight'].includes(value)
          ? undefined
          : key,
        target,
      )
    else if (type === 'focus' && columns.some((c) => c.id === key)) setFocus(key)
    else if (type === 'wheel' && !expanded) surface.current?.scrollBy({ left: +value })
    else if (type === 'edge') edge(key, value)
    else if (type === 'resize-column') resizeColumn(key, value)
    else if (type === 'expand') {
      if (value === '1') setExpanded(key)
      else if (expanded === key) setExpanded('')
    } else if (type === 'close' && target?.mode === 'compose' && target.profile === who) {
      // A draft can outlive a deck switch or an explicit account change.
      void change({ type: 'posted', deck: target.deck, primary: target.primary, profile: who }).then(closePanel)
    } else if (type === 'menu') deckMenuAction(JSON.parse(value), key, who)
    else if (type === 'image')
      notify(
        value === 'copy-image ok'
          ? t('画像をコピーしました', 'Image copied')
          : value.startsWith('copy-image')
            ? t('画像をコピーできませんでした', 'Could not copy the image')
            : t('画像を保存できませんでした', 'Could not save the image'),
      )
    else if (type === 'drop') addLink(value, account(state, who!))
    else if (type === 'post-search') search(value, false, queryUrl(value, true), who)
    else if (type === 'prior') search('', true, value, who)
    else if (type === 'listName') {
      // The first heading can arrive before the shell receives its location.
      const list: { id: string; name: string } = JSON.parse(value)
      saveListName(list, state)
      setPage(key, { list })
    } else if (type === 'still') {
      setPage(key, { still: value })
    } else if (type === 'timer') {
      const timer: RefreshTimer = JSON.parse(value)
      setCountdown(key, timer)
      // Seconds alone do not change the deck. A tile's own countdown shows them.
      setPages((prev) =>
        sameCountdown(prev[key]?.timer, timer) ? prev : { ...prev, [key]: { ...prev[key], timer } },
      )
    } else if (['auto', 'location', 'loading', 'error'].includes(type)) {
      if (type === 'location' && prefs.mediaViewer && columns.some((c) => c.id === key)) {
        if (/\/status\/\d+\/photo\/\d+/.test(value)) setExpanded(key)
        else if (expanded === key) setExpanded('')
      }
      setPage(key, { [type]: value })
    }
  }
  const signals = useRef(signal)
  signals.current = signal
  useLayoutEffect(() => window.deck.onSignal((e) => signals.current(e)), [])
  useEffect(() => {
    // WebView2 would offer its browser menu, such as Reload, on the app's own controls.
    const listener = (e: MouseEvent) => {
      const editing = e.target instanceof Element && e.target.closest('input, textarea')
      if (!editing && !window.getSelection()?.toString()) e.preventDefault()
    }
    window.addEventListener('contextmenu', listener)
    return () => window.removeEventListener('contextmenu', listener)
  }, [])
  function onKey(e: KeyboardEvent, panel?: Panel) {
    const target = e.target as HTMLElement | null
    const edit = !!(target?.isContentEditable || target?.closest?.('input,textarea,select'))
    const key = keyAction(e, edit, prefs.shortcuts)
    if (!key && !edit && browserCommand(e)) e.preventDefault()
    if (
      !key ||
      (key === 'quit' && !windowAction) ||
      (key === 'compose' && offline && !window.deck.capabilities.demo) ||
      (panel && key !== 'escape' && key !== 'quit' && panel.mode !== 'compose') ||
      (offline && panel?.mode === 'compose' && key === 'submit')
    )
      return
    e.preventDefault()
    keyboard(key, undefined, panel)
  }
  // Register with the first commit. A passive effect runs after the window appears and can miss an early key.
  useLayoutEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if (e.key === 'Control' && (!panel || e.type === 'keyup')) setNumbers(e.type === 'keydown')
      if (e.type === 'keydown') onKey(e, panel)
    }
    window.addEventListener('keydown', listener)
    window.addEventListener('keyup', listener)
    return () => {
      window.removeEventListener('keydown', listener)
      window.removeEventListener('keyup', listener)
    }
  })
  function failureReason(code: string) {
    if (code === 'login')
      return t('通常の X 画面に戻してログインしてください', 'Switch to normal X view and sign in')
    if (/NAME_NOT_RESOLVED|HostNameNotResolved/.test(code))
      return t(
        'X につながりません。インターネット接続を確認してください',
        'Could not reach X. Check your internet connection.',
      )
    if (/timeout|timed_?out/i.test(code))
      return t('X からの返事がなく時間切れになりました', 'X did not respond in time')
    if (code === 'empty') return t('ポストを読み込めませんでした', 'Could not load posts')
    if (code === 'words') return t('ワードの絞り込みに失敗しました', 'Could not load word filters')
    if (code === 'HTTP 429')
      return t(
        '短時間に読み込みが集中したため一時的に止められています。少し待ってからやり直してください',
        'X temporarily limited loading. Wait a moment and try again.',
      )
    if (/^HTTP (\d{3})$/.test(code))
      return t(`X 側でエラーが起きました（エラー番号 ${code.slice(5)}）`, `X returned an error (${code})`)
    return t('インターネット接続を確認してください', 'Check your internet connection')
  }
  function guest(key: string, column = false) {
    const p = page(key)
    return (
      <div className="web" id={'web-' + key}>
        {column && <span className="web-clip" />}
        {column && p.still ? (
          <img
            className="refresh-still"
            alt=""
            draggable={false}
            src={p.still}
            onLoad={(e) => {
              const image = e.currentTarget
              // Keep X in front until the shell has painted the old frame.
              requestAnimationFrame(() =>
                requestAnimationFrame(() => {
                  if (image.isConnected) command(key, 'still-ready')
                }),
              )
            }}
            onError={() => command(key, 'still-cancel')}
            onPointerEnter={() => command(key, 'still-cancel')}
            onPointerDown={() => command(key, 'still-cancel')}
          />
        ) : p.error ? (
          <div className="empty" role="alert">
            <CloudOff size={32} />
            <b>{t('表示できませんでした', 'Could not display this page')}</b>
            <small>{failureReason(p.error)}</small>
            <button className="secondary" onClick={() => command(key, 'reload')}>
              {t('再試行', 'Retry')}
            </button>
          </div>
        ) : p.loading === 'waiting' ? (
          <span role="status">{t('読み込み待ち', 'Waiting to load')}</span>
        ) : column && info.hideLoadedPlaceholder && p.loading === '0' ? null : (
          <div className="spinner" aria-label={t('読み込み中', 'Loading')} />
        )}
      </div>
    )
  }
  function renderPanel(panel: Panel) {
    const close = closePanel
    async function create(profile: string, next: ProfileDestination) {
      if (next === 'column') await window.deck.panel({ mode: 'add', profile })
      else await window.deck.panel({ mode: 'settings', page: settingsPages.decks, newDeckProfile: profile })
      if (panel.mode === 'settings' && next === 'deck') return
      if (boot.panel || window.deck.capabilities.desktop) close()
    }
    switch (panel.mode) {
      case 'add':
        return (
          <AddColumn
            key={panel.initialKind}
            initialKind={panel.initialKind}
            state={state}
            close={close}
            selected={account(state, panel.profile)}
            setProfile={(profile) => setPanel({ ...panel, profile })}
            targets={columns.map((c) => ({ id: c.id, title: title(c) }))}
            add={async (c, below) => {
              if (await add(c, c.kind !== 'web', below)) close()
            }}
          />
        )
      case 'edit': {
        const c = columns.find((c) => c.id === panel.column)
        return c ? (
          <EditColumn
            column={{ ...c, url: columnUrl(c, account(state, c.profile)) }}
            defaults={prefs.defaults}
            words={prefs.blockedWords}
            allowed={prefs.allowedWords}
            addWord={(addWord) => setPanel({ mode: 'settings', page: settingsPages.filters, addWord, tile: c.id })}
            profiles={state.profiles}
            current={c.kind === 'web' ? undefined : panel.current}
            air={info.runtime.name === 'WebView2'}
            close={close}
            guard={unsaved}
            pixels={panel.pixels}
            share={panel.share}
            others={groupOf(c.id).filter((t) => t !== c && !fixed(t)).length}
            position={columns.indexOf(c)}
            count={columns.length}
            save={async (patch, to) => {
              if (await change({ type: 'edit-column', id: c.id, patch, to })) close()
            }}
            duplicate={async (v) => {
              if (await change({ type: 'add-column', column: { ...v, id: id() } })) close()
            }}
            confirm={!!panel.confirmRemove}
            setConfirm={(confirmRemove) => show({ ...panel, confirmRemove })}
            lastDeckTitle={lastTile ? deckTitle : undefined}
            remove={async (removeDeck) => {
              if (await change({ type: 'remove-column', id: c.id, keepDeck: !removeDeck })) close()
            }}
          />
        ) : null
      }
      case 'storage':
        if (!window.deck.capabilities.storage || !info.storage) return null
        return (
          <Modal title={t('保存先と設定の復元', 'Storage and restore')} close={close} className="storage-dialog">
            <StorageForm info={info} cancel={close} />
          </Modal>
        )
      case 'settings':
        return (
          <Settings
            state={state}
            update={update}
            setUpdate={setUpdate}
            frontDeck={frontDeck}
            navigate={navigate}
            open={open}
            change={change}
            close={close}
            login={login}
            create={create}
            storage={() => setPanel({ mode: 'storage' })}
            first={panel}
            info={info}
            notify={notify}
          />
        )
      case 'picture':
        return <Lightbox src={panel.src} download={prefs.download} close={close} />
      case 'detail':
        return <DemoDetail post={posts.find((p) => p.id === panel.post)!} actions={actions} close={close} />
      case 'login':
        return (
          <Modal
            title={
              panel.choose ? t('ログイン方法を選択', 'Choose a sign-in method') : t('X にログイン', 'Sign in to X')
            }
            className={panel.choose ? 'native auth-chooser' : 'native'}
            close={close}
            footer={
              <>
                <span className="grow">https://x.com</span>
                {(panel.choose || !pages.login?.error) && (
                  <button
                    className="secondary"
                    onClick={() => {
                      if (!panel.choose) command('login', 'list-auth-options')
                      setPanel({ ...panel, choose: !panel.choose })
                    }}
                  >
                    {panel.choose ? t('X の画面に戻る', 'Back to X') : t('別のログイン方法', 'Other sign-in methods')}
                  </button>
                )}
                {!panel.choose && !pages.login?.error && (
                  <button className="secondary" onClick={() => command('login', 'reload')}>
                    {t('再読み込み', 'Reload')}
                  </button>
                )}
              </>
            }
          >
            {panel.choose ? (
              <AuthMethods
                methods={pages.login?.methods || []}
                choose={(method) => {
                  setPanel({ ...panel, choose: false, prompted: ['app', 'sms', 'backup'].includes(method) })
                  requestAnimationFrame(() => command('login', 'auth:' + method))
                }}
              />
            ) : (
              guest('login')
            )}
          </Modal>
        )
      case 'setup':
        return (
          <Setup
            defaults={prefs.defaults}
            topics={prefs.defaultSnoozedTopics}
            profile={panel.profile}
            close={close}
            done={async (p, next) => {
              if (!(await change({ type: 'register', profile: p }))) return
              if (next) await create(p.id, next)
              else close()
            }}
          />
        )
      case 'compose':
        return offline ? (
          <DemoCompose
            reply={panel.reply}
            close={close}
            send={async (body, image) => {
              const post: Post = {
                id: id(),
                name: demo.name,
                avatar: 'user',
                handle: demo.handle,
                minutes: 0,
                isReply: !!panel.reply,
                stats: [0, 0, 0],
                body,
                image,
              }
              await window.deck.capabilities.demo?.demo(post)
              close()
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
              </>
            }
          >
            {guest('compose')}
          </Modal>
        )
      case 'search': {
        const url = panel.url
        const displayUrl = page('search').location || url
        const searches = searchesFor(state, panel.profile)
        const savable = url && savedSearch(displayUrl, [])[0]
        const full = searches.length >= savedSearchLimit && !searches.includes(savable)
        // Only a search opened from outside should replace the user's text.
        const update = (patch: Partial<typeof panel>) => setPanel({ ...panel, query: undefined, ...patch })
        const changed = () => update({ url: '' })
        return (
          <Modal
            title={t('検索', 'Search')}
            className={url ? 'native search-modal' : 'search-modal'}
            close={close}
            footer={
              <>
                <Profiles
                  items={state.profiles}
                  value={panel.profile}
                  change={(profile) => {
                    setPage('search', { location: '', error: '' })
                    update({ profile })
                  }}
                />
                <div className="grow" />
                {url && window.deck.capabilities.detachSearch && (
                  <button
                    className="secondary detach-search"
                    onClick={() => window.deck.capabilities.detachSearch?.(panel.profile, url)}
                  >
                    {t('別窓で開く', 'Open in new window')}
                  </button>
                )}
                {savable && (
                  <button
                    className="secondary"
                    disabled={full || searches.includes(savable)}
                    onClick={() => change({ type: 'saved-search', profile: panel.profile, url: savable })}
                  >
                    {searches.includes(savable) ? t('保存済み', 'Saved') : t('検索を保存', 'Save search')}
                  </button>
                )}
                {url && (
                  <button
                    className="primary"
                    onClick={async () => {
                      if (await addLink(displayUrl, account(state, panel.profile), !panel.prior)) close()
                    }}
                  >
                    <Plus size={16} />
                    {t('タイルに追加', 'Add as tile')}
                  </button>
                )}
              </>
            }
          >
            <form
              className="search-form row"
              onSubmit={(e) => {
                e.preventDefault()
                if (!query.trim()) return
                setPage('search', { location: '', error: '' })
                update({ url: xUrl(query) || queryUrl(query, latest) })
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
                    update({ url: xUrl(query) || queryUrl(query, e.target.value === 'live') })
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
            {savable && full && (
              <small role="status" style={{ margin: '0 18px 10px' }}>
                {t(
                  `保存済み検索は${savedSearchLimit}件までです。タイルを追加しても検索条件は保存されません。`,
                  `You have ${savedSearchLimit} saved searches. Adding a tile will not save this search.`,
                )}
              </small>
            )}
            {url ? (
              offline ? (
                <div className="demo-results" style={siteStyle}>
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
                {!searches.length && (
                  <p className="hint">
                    {t(
                      '検索を保存するか、検索結果をタイルに追加すると、ここに表示されます。',
                      'Save a search or add it to a deck to see it here.',
                    )}
                  </p>
                )}
                {searches
                  .filter((u) => !query || new URL(u).searchParams.get('q')?.includes(query))
                  .map((u) => (
                    <div className="line" key={u}>
                      <button className="link" onClick={() => search('', false, u, panel.profile)}>
                        <Search size={16} />
                        <span title={new URL(u).searchParams.get('q') ?? ''}>
                          {new URL(u).searchParams.get('q')}
                        </span>
                        <small>
                          {new URL(u).searchParams.get('f') === 'live' ? t('最新', 'Latest') : t('話題', 'Top')}
                        </small>
                      </button>
                      <IconButton
                        icon={Trash2}
                        label={t('削除', 'Delete')}
                        onClick={() => change({ type: 'saved-search', profile: panel.profile, previous: u })}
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
    if (c.kind === 'home')
      return c.homeTab === 'following' ? t('フォロー中', 'Following') : t('おすすめ', 'For you')
    if (c.kind === 'notifications') return t('すべての通知', 'All notifications')
    if (c.kind === 'bookmarks') return t('保存したポスト', 'Saved posts')
    if (c.kind === 'search')
      return new URL(c.url).searchParams.get('f') === 'live' ? t('最新', 'Latest') : t('話題', 'Top')
    return kinds[c.kind][en ? 2 : 1]
  }
  // Both surfaces render the same controls and the same timer snapshot.
  function columnControls(c: Column) {
    const tile = sources.get(c.id)?.id ?? c.id
    const p = page(tile)
    const web = c.kind === 'web'
    const enlarged = expanded === c.id
    const currentUrl = p.location || columnUrl(c, account(state, c.profile))
    const away = !web && !atBase(currentUrl, columnUrl(c, account(state, c.profile)))
    const notifications = c.kind === 'notifications'
    const base = notifications ? 0 : c.refreshSeconds
    const currentTimer = (value?: RefreshTimer) => (!notifications && value?.base === base ? value : undefined)
    const timer = currentTimer(p.timer)
    // A live guest may outlast a shell reload and not repeat its last status.
    const reported = timer?.refreshing
      ? 'running'
      : p.auto && p.auto !== 'off' && p.auto !== 'loading'
        ? p.auto
        : timer && !timer.paused
          ? 'running'
          : 'busy'
    const status =
      !base && !notifications
        ? 'off'
        : prefs.rateReservePercent === 100
          ? 'reserved'
          : enlarged
            ? 'media'
            : idle
              ? 'idle'
              : timer?.wait
                ? 'limit'
                : away
                  ? 'away'
                  : reported
    const enableSeconds = resumeSeconds(c)
    const interval = timer?.interval ?? base
    const timed = !web && !offline && !enlarged && interval > 0 && !p.error
    const paused = status !== 'running' || !!timer?.paused
    const updating = p.loading === '1' || !!timer?.refreshing
    // An incremental refresh only asks for new posts until the guest finds some.
    const incremental = !sources.has(c.id) && incrementalTimeline(c.url)
    const checking = incremental && p.loading !== '1' && !!timer?.refreshing && p.auto !== 'loading'
    const idleLabel = t(
      '無操作のため一時停止中。マウスやキーボードの操作で再開します。',
      'Paused due to inactivity. Move the mouse or press a key to resume.',
    )
    function reloadLabel(live?: RefreshTimer) {
      const remaining = live?.remaining ?? interval
      const seconds = live?.wait || remaining
      const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
      return updating
        ? checking
          ? t('新着を確認中', 'Checking for new posts')
          : t('読み込み中', 'Loading')
        : status === 'reserved'
          ? t(
              '自動更新を停止中（手動用に 100% 残す設定のため）',
              'Paused because 100% of the loading limit is reserved for manual use',
            )
          : idle
            ? idleLabel
            : timer?.wait
              ? t('自動更新を一時待機中・回復まで残り ', 'Auto refresh waiting for quota reset · ') + time
              : paused && !remaining
                ? t('更新待ち', 'Refresh pending')
                : (paused
                    ? t('一時停止中・残り ', 'Paused · remaining ')
                    : interval > base
                      ? t(
                          '読み込み回数を節約してゆっくり更新中・残り ',
                          'Refreshing slower to save loads · remaining ',
                        )
                      : incremental
                        ? t('新着の取得まで残り ', 'Refresh in ')
                        : t('ページの更新まで残り ', 'Reload in ')) + time
    }
    const statusLabel: Record<string, string> = {
      idle: idleLabel,
      media: t('画像や動画を閉じると再開', 'Resumes after closing media'),
      hover: t('マウスを外すと自動更新を再開', 'Move the pointer away to resume auto refresh'),
      edit: t('入力中のため停止', 'Paused while typing'),
      scroll: t('先頭に戻ると再開', 'Return to top to resume'),
      busy: t('他の操作や読み込みが終わると再開', 'Resumes when other activity finishes'),
      away: t('元のページに戻ると再開', 'Return to the original page to resume'),
    }
    const progress = timed && (
      <Countdown tile={tile}>
        {(value) => {
          const live = currentTimer(value)
          const label = reloadLabel(live)
          return (
            <progress
              className="reload-progress"
              max={interval}
              // Without a value the bar is indeterminate and shows activity instead.
              value={updating ? undefined : (live?.remaining ?? interval)}
              aria-label={t('次の更新までの時間', 'Time to next refresh')}
              aria-valuetext={label}
              data-paused={!!paused}
              data-checking={checking}
              title={label}
            />
          )
        }}
      </Countdown>
    )
    const Icon = kinds[c.kind][0]
    const kindIcon = (
      <span className="column-kind">
        <Icon className="kind-icon" size={20} />
        {c.profile && state.profiles.length > 1 && <Badge profile={account(state, c.profile)} />}
      </span>
    )
    const autoStatus = !web && !offline && (notifications || base > 0) && paused && (
      <Countdown tile={tile}>
        {(value) => {
          const reason =
            t('自動更新を一時停止中', 'Auto refresh paused') +
            ' · ' +
            (statusLabel[status] ?? reloadLabel(currentTimer(value)))
          return (
            <span
              className="auto-status"
              data-state={status === 'running' ? 'waiting' : status}
              role="img"
              aria-label={reason}
              title={reason}
            >
              <Pause size={14} fill="currentColor" aria-hidden="true" />
            </span>
          )
        }}
      </Countdown>
    )
    const buttons = (
      <div className="head-actions">
        {!enlarged && groupOf(c.id).length > 1 && (
          <IconButton
            icon={fixed(c) ? PinOff : Pin}
            size={15}
            className={fixed(c) ? 'height-lock locked' : 'height-lock'}
            label={fixed(c) ? t('高さのキープを解除', 'Release height') : t('今の高さをキープ', 'Keep height')}
            onClick={() => toggleHeight(c)}
          />
        )}
        {!web && !offline && !notifications && !base && (
          <IconButton
            className="enable-refresh"
            icon={Play}
            size={15}
            label={t(
              `自動更新を開始（${enableSeconds} 秒ごと）`,
              `Enable auto refresh every ${enableSeconds} seconds`,
            )}
            onClick={() => change({ type: 'edit-column', id: c.id, patch: { refreshSeconds: enableSeconds } })}
          />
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
            label={
              window.deck.capabilities.web && prefs.preferredBrowser === 'web'
                ? t('Webタイルで開く', 'Open in Web tile')
                : t('外部ブラウザで開く', 'Open in external browser')
            }
            size={16}
            onClick={(event) => window.deck.link(currentUrl, c.profile, event.shiftKey, c.id)}
          />
        )}
        {supported(c) && (
          <IconButton
            className={updating ? 'spin' : ''}
            icon={RefreshCw}
            size={16}
            label={t('再読み込み', 'Reload')}
            onClick={() => reload(c.id)}
          />
        )}
        <IconButton
          icon={SlidersHorizontal}
          size={17}
          label={t('タイル設定', 'Tile settings')}
          onClick={() => openTileSettings(c)}
        />
      </div>
    )
    const back = away && (
      <IconButton icon={ArrowLeft} label={t('戻る', 'Back')} onClick={() => command(c.id, 'back')} />
    )
    return { progress, autoStatus, kindIcon, buttons, back, away, timed, enlarged }
  }
  const controls = columns.map(columnControls)
  function stackView(group: Column[], stackIndex: number) {
    const first = group[0]
    const width = sizing?.id === first.id ? sizing.width : first.width
    const start = columns.indexOf(first)
    return (
      <div
        key={first.id}
        className="tile-stack"
        data-first={first.id}
        style={width ? { flex: '0 0 ' + width + 'px' } : undefined}
      >
        {group.map((c, row) => columnView(c, start + row, group, row, stackIndex))}
      </div>
    )
  }
  // The dot colour alone shows the level; the label names it for assistive technology and on hover.
  function linkPrioritySwitch(c: Column) {
    const stored = c.linkPriority ?? 'normal'
    const shown = effectiveLinkPriority(state, c)
    const labels = {
      normal: t('リンクの受け皿: なし', 'Link target: off'),
      deck: t('リンクの受け皿: このデッキのリンクをここで開く', 'Link target: open this deck’s links here'),
      all: t('リンクの受け皿: すべてのデッキのリンクをここで開く', 'Link target: open links from every deck here'),
    }
    const paused =
      stored !== shown
        ? t(
            '（別のタイルがすべてのデッキ用のため現在は使いません）',
            ' (inactive while another tile takes every deck’s links)',
          )
        : ''
    const externalNote =
      stored !== 'normal' && prefs.preferredBrowser !== 'web'
        ? t(
            '（現在は外部ブラウザ優先のため、右クリックからWebタイルを選んだときだけ使います）',
            ' (external browser is preferred, so this is used only when opening in a Web tile from the menu)',
          )
        : ''
    const profile = c.profile ? ' · ' + account(state, c.profile).name : ''
    const label = labels[stored] + profile + paused + externalNote
    return (
      <button
        type="button"
        className="link-priority"
        data-level={shown}
        aria-label={label}
        title={label + t(' · クリックで切り替え', ' · Click to switch')}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          void change({ type: 'link-priority', id: c.id, level: nextLinkPriority(stored) })
        }}
      >
        <span className="link-dot" />
      </button>
    )
  }
  function columnView(c: Column, i: number, group: Column[], row: number, stackIndex: number) {
    const source = sources.get(c.id)
    const key = source?.id ?? c.id
    const { error, reloadFailure, lastLoaded } = page(key)
    const shown = columnDisplay(state, c)
    const web = c.kind === 'web'
    const active = current?.id === c.id
    const height = group.length > 1 ? (resized?.find((t) => t.id === c.id) ?? c).height : undefined
    const wholeGroup = insertion?.edge || insertion?.side === 'before' || insertion?.side === 'after'
    const marker =
      insertion && (wholeGroup ? group === insertionGroup : insertion.target === c.id)
        ? 'insert-' + (insertion.edge ?? insertion.side)
        : ''
    const { progress, autoStatus, kindIcon, buttons, back, away, timed, enlarged } = controls[i]
    return (
      <section
        key={c.id}
        id={'col-' + c.id}
        className={[
          'column',
          web ? 'web-column' : '',
          active ? 'active' : '',
          timed ? 'timed' : '',
          drag === c.id ? 'drag-source' : '',
          marker,
          enlarged ? 'expanded' : '',
        ].join(' ')}
        style={{ flex: height?.unit === 'px' ? '0 0 ' + height.value + 'px' : (height?.value ?? 100) + ' 0 0px' }}
        onMouseDown={() => {
          cancelReveal()
          setFocus(c.id)
        }}
        onWheelCapture={(e) => {
          if (
            !e.isTrusted ||
            !e.deltaY ||
            e.ctrlKey ||
            e.shiftKey ||
            expanded ||
            !(e.target as Element).closest('.feed,.web')
          )
            return
          if (prefs.activateOnScroll) {
            setFocus(c.id)
            if (!document.hasFocus() || guarded) command(c.id, 'wheel-focus')
          }
          // The wheel can hit the captured frame or its container during the handoff.
          if ((e.target as Element).matches('.refresh-still,.web') && Math.abs(e.deltaY) >= Math.abs(e.deltaX))
            command(c.id, 'still-wheel:' + e.deltaY)
        }}
        onPointerMove={(e) => {
          if (e.buttons || drag || e.pointerType === 'touch' || (e.target as Element).closest('.tile-divider'))
            return cancelReveal(c.id)
          const box = e.currentTarget.getBoundingClientRect()
          const y = e.clientY - box.top
          const nearJump =
            y < 30 &&
            nearHeadButton(e.clientX - box.left, box.width) &&
            e.currentTarget.querySelector<HTMLElement>('.deck-head-up')?.offsetWidth
          if (y < 30 && !nearJump) edge(c.id, 'title:' + e.clientX)
          else {
            cancelReveal(c.id)
            if (titlesVisible && !(e.target as Element).closest('.col-head')) setTitleState('hidden')
          }
        }}
        onPointerLeave={() => cancelReveal(c.id)}
      >
        {numbers && !expanded && <span className="tile-number">{i + 1}</span>}
        {row > 0 && !expanded && !drag && !incoming && (
          <div
            className="tile-divider"
            role="separator"
            aria-orientation="horizontal"
            title={
              fixed(c) || fixed(group[row - 1])
                ? t('ドラッグで高さを変更', 'Drag to resize')
                : t(
                    'ドラッグで高さを変更、ダブルクリックで上下を均等に',
                    'Drag to resize or double-click to equalize',
                  )
            }
            onPointerDown={(e) => resizeHeight(e, group, row)}
            onDoubleClick={() => void change({ type: 'equalize', lower: c.id })}
          />
        )}
        {stackIndex > 0 && !expanded && !drag && !incoming && (
          <div
            className="resize-grip"
            aria-hidden="true"
            onPointerDown={(e) => resizeFrom(e.nativeEvent, (value) => resizeColumn(c.id, value))}
          />
        )}
        {progress}
        <header
          className={grab?.key === c.id ? 'col-head grabbed' : 'col-head'}
          onFocus={(e) => {
            if (!titlesVisible && e.target.matches(':focus-visible')) {
              cancelReveal()
              setTitleState('waiting')
            }
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && !surface.current?.querySelector('.col-head:hover'))
              setTitleState('hidden')
          }}
          onClickCapture={(e) => {
            // After a mouse click, a later shortcut (e.g. F9) can turn retained
            // focus into :focus-visible and pin the entire row over the timeline.
            const active = document.activeElement
            if (e.detail > 0 && active instanceof HTMLElement && e.currentTarget.contains(active)) active.blur()
            if (dragged.current && e.detail) e.stopPropagation()
          }}
          // A refresh image can disappear directly under the pointer.
          // Chromium then sends pointerover without a matching pointerout
          // on the removed node, so React may skip a synthetic pointerenter.
          onPointerOver={() => {
            if (!offline) command(c.id, 'header-enter')
          }}
          onPointerLeave={() => {
            if (!offline) command(c.id, 'header-leave')
          }}
          {...dragHandlers(c)}
          onContextMenu={(e) => tileMenu(e, c)}
          onClick={() => go(c.id)}
          onDoubleClick={(e) => {
            if (!(e.target as Element).closest('button')) reload(c.id)
          }}
        >
          {back}
          {kindIcon}
          <button
            className="col-title"
            data-away={away || undefined}
            title={title(c) + ' · Ctrl+' + (i + 1)}
            onClick={() => {
              if (away) command(c.id, 'base')
            }}
          >
            {title(c)}
          </button>
          {autoStatus}
          {buttons}
          {web && linkPrioritySwitch(c)}
          <IconButton
            key={web ? 'web' : titleState}
            className="tile-close"
            icon={X}
            size={16}
            label={t('タイルを閉じる', 'Close tile')}
            disabled={!web && titleState !== 'ready'}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              if (!web) setTitleState('hidden')
              closeTile(c)
            }}
          />
        </header>
        {web && !window.deck.capabilities.web ? (
          <p role="status">
            {t('この環境では Web タイルを使えません', 'Web tiles are unavailable on this device')}
          </p>
        ) : web ? (
          <WebTile
            key={c.url}
            id={c.id}
            profile={c.profile}
            url={c.url}
            navigation={c.url ? page(c.id).web : undefined}
            en={en}
            addons={addons}
          />
        ) : offline && !window.deck.capabilities.demo ? (
          <p role="status">{t('アカウントを追加してください', 'Add an account to view this tile')}</p>
        ) : offline ? (
          <div className="demo-column" style={siteStyle}>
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
            <div
              ref={feedScrollbar}
              className="feed"
              data-shrink={shown.images?.shrink || undefined}
              data-blur={shown.images?.blur || undefined}
              tabIndex={0}
              id={'feed-' + c.id}
            >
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
              <DemoFeed
                tile={c.id}
                column={shown}
                words={prefs.blockedWords}
                allowed={prefs.allowedWords}
                actions={actions}
                posts={posts}
                selected={selected[c.id]}
                login={login}
              />
            </div>
          </div>
        ) : source ? (
          <SharedTimeline
            key={source.id}
            column={shown}
            prefs={prefs}
            en={en}
            posts={timelines.get(source.id)}
            error={error && failureReason(error)}
            retry={() => reload(c.id)}
            open={(url) => search('', false, url, c.profile)}
            original={() => original([c.id])}
          />
        ) : (
          guest(c.id, true)
        )}
        {reloadFailure && !error && !enlarged && (
          <div className="reload-failure" role="status">
            <span>
              <strong>{t(`${title(c)}の更新に失敗`, `Could not refresh ${title(c)}`)}</strong>
              {failureReason(reloadFailure)}
              {lastLoaded && (
                <time dateTime={new Date(lastLoaded).toISOString()}>
                  {t('最終読み込み ', 'Last loaded ')}
                  {new Date(lastLoaded).toLocaleString(en ? 'en' : 'ja', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </time>
              )}
            </span>
            <button className="secondary" onClick={() => reload(c.id)}>
              {t('再試行', 'Retry')}
            </button>
            <IconButton
              icon={X}
              label={t('更新エラーを閉じる', 'Dismiss refresh error')}
              onClick={() => setPage(key, { reloadFailure: undefined })}
            />
          </div>
        )}
      </section>
    )
  }
  const fullscreenButton = windowAction && (
    <IconButton
      icon={fullscreen ? Minimize2 : Maximize2}
      aria-keyshortcuts={ariaShortcuts('fullscreen', prefs.shortcuts)}
      label={fullscreen ? t('全画面表示を終了', 'Exit fullscreen') : t('全画面表示', 'Enter fullscreen')}
      onClick={() => windowAction('fullscreen')}
    />
  )
  const [searchKey] = shortcutKeys('search', prefs.shortcuts)
  const addTitle = t('タイルを追加', 'Add tile')
  const deckTitle = deck.title || t('メインデッキ', 'Main deck')
  const settingsTitle = t('設定', 'Settings')
  const reloadTitle = t('全タイルを更新', 'Reload all tiles')
  const addPanel = () => setPanel({ mode: 'add', profile: profile.id })
  const message = toast && (
    <div className="toast" role="status">
      <span>{toast.text}</span>
      {toast.undo && (
        <button
          type="button"
          className="link"
          onClick={() => {
            clearTimeout(toastTimer.current)
            setToast(undefined)
            toast.undo?.(change)
          }}
        >
          {t('元に戻す', 'Undo')}
        </button>
      )}
    </div>
  )
  const ui = {
    en,
    avatars,
    browsers,
    manageAccounts: () => setPanel({ mode: 'settings', page: settingsPages.accounts }),
  }
  if (panel)
    return (
      <UiContext.Provider value={ui}>
        {renderPanel(panel)}
        {message}
      </UiContext.Provider>
    )
  return (
    <UiContext.Provider value={ui}>
      <div
        className={[
          'app',
          maximized ? 'maximized' : '',
          fullscreen ? 'fullscreen' : '',
          sidebar || (drag && grab?.fromRail) ? 'drawer-open' : '',
          preferNarrow ? 'drawer-compact' : '',
          toolbar ? 'tools-open' : 'quiet',
        ].join(' ')}
        data-scroll-x={scrolling || undefined}
        onPointerMoveCapture={(e) => {
          // The edge trigger disappears on reveal and may never receive a leave.
          if (overToolbar.current && !(e.target as Element).closest('.topbar, .reveal-tools')) hideLater()
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={drop}
      >
        <div
          className="topbar"
          inert={!toolbar}
          role="toolbar"
          aria-label={t('操作バー', 'Toolbar')}
          onPointerEnter={hoverToolbar}
          onDoubleClick={(e) => {
            if (fullscreen && !(e.target as Element).closest('button, .searchbox'))
              void windowAction?.('fullscreen')
          }}
          onPointerDown={(e) => {
            if (!dragCaption || fullscreen || e.button !== 0 || !e.isPrimary) return
            caption.current = null
            if (e.pointerType !== 'mouse') return
            const control = (e.target as Element).closest('button, input')
            if (!control) return
            if (control instanceof HTMLInputElement) {
              if (composing.current || e.shiftKey || overSearchText(control, e.clientX)) return
              e.preventDefault()
              control.focus()
              const end = control.value.length
              control.setSelectionRange(end, end)
            }
            control.setPointerCapture(e.pointerId)
            caption.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
          }}
          onPointerMove={(e) => {
            hoverToolbar()
            const start = caption.current
            if (!start || start === 'dragged' || start.id !== e.pointerId || !(e.buttons & 1)) return
            if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < 4) return
            caption.current = 'dragged'
            const control = e.target as Element
            control.releasePointerCapture(e.pointerId)
            void dragCaption?.('drag-window')
          }}
          onLostPointerCapture={(e) => {
            const start = caption.current
            if (start && start !== 'dragged' && start.id === e.pointerId) caption.current = null
          }}
          onClickCapture={(e) => {
            if (caption.current !== 'dragged' || !e.detail) return
            e.preventDefault()
            e.stopPropagation()
          }}
          onPointerLeave={(e) => {
            // WebView2 can report a leave when Windows takes over a draggable gap.
            if (!toolbarPinned && window.deck.capabilities.watchCaptionExit)
              return window.deck.capabilities.watchCaptionExit(e.currentTarget.clientHeight)
            if (!pointerOver(e, '.topbar:hover')) hideLater()
          }}
          onKeyDown={reveal}
          onFocus={reveal}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && !overToolbar.current) hideLater()
          }}
        >
          {offline && window.deck.capabilities.demo && <span className="demo-flag">{t('デモ', 'Demo')}</span>}
          <form
            className="searchbox"
            role="search"
            onSubmit={(e) => {
              e.preventDefault()
              quickSearch()
            }}
          >
            <Search className="search-leading" size={16} aria-hidden />
            <input
              ref={searchInput}
              type="search"
              aria-label={t('X を検索', 'Search X')}
              placeholder={t('X を検索', 'Search X')}
              title={t('キーワード、@ユーザー名、X の URL', 'Keywords, @user, X link')}
              value={quickText}
              onChange={(e) => {
                setQuickText(e.target.value)
                reveal()
              }}
              onCompositionStart={() => {
                composing.current = true
              }}
              onCompositionEnd={() => {
                composing.current = false
                reveal()
              }}
              onBlur={() => {
                composing.current = false
              }}
            />
            {!quickText && searchKey && <kbd>{comboLabel(searchKey, ' ')}</kbd>}
            <IconButton
              icon={SlidersHorizontal}
              size={16}
              label={t('検索ウィンドウと保存済み検索', 'Search window and saved searches')}
              onClick={searchOptions}
            />
            <button className="quick-submit" type="submit">
              {t('検索', 'Search')}
            </button>
          </form>
          <div className="tool-group">
            {(!offline || window.deck.capabilities.demo) && (
              <button
                ref={composeButton}
                type="button"
                className="primary write"
                onClick={() => compose()}
                title={[t('新規ポスト', 'Compose'), shortcutHint('compose', prefs.shortcuts)]
                  .filter(Boolean)
                  .join(' · ')}
              >
                <Feather size={16} />
                {t('ポスト', 'Compose')}
              </button>
            )}
            <div className="window-group">
              {offline && (
                <button className="login" title={t('X にログイン', 'Sign in to X')} onClick={login}>
                  <LogIn size={16} />
                  {t('X にログイン', 'Sign in to X')}
                </button>
              )}
              <IconButton
                icon={Pin}
                size={16}
                disabled={toolbarLocked}
                aria-pressed={toolbarPinned}
                label={
                  fullscreen
                    ? t('全画面表示中は常に表示', 'Always visible in fullscreen')
                    : maximized
                      ? t('最大化中は常に表示', 'Always visible while maximized')
                      : prefs.pinToolbar
                        ? t('操作バーを自動で隠す', 'Auto-hide toolbar')
                        : t('操作バーを常に表示', 'Pin toolbar')
                }
                onClick={() => change({ type: 'preferences', patch: { pinToolbar: !prefs.pinToolbar } })}
              />
              {windowAction && (nativeCaption || info.clientCaption || info.deckControls) && (
                <div className="window-buttons">
                  <IconButton
                    icon={Minus}
                    size={15}
                    label={t('このデッキを隠す', 'Hide this deck')}
                    onClick={() => windowAction('minimize')}
                  />
                  {fullscreen ? (
                    fullscreenButton
                  ) : (
                    <IconButton
                      icon={maximized ? Copy : Square}
                      size={13}
                      label={maximized ? t('元に戻す', 'Restore window') : t('最大化', 'Maximize')}
                      onClick={() => windowAction('maximize')}
                    />
                  )}
                  <IconButton
                    icon={X}
                    size={17}
                    label={
                      nativeCaption
                        ? t('このデッキをトレイに隠す', 'Hide this deck to tray')
                        : t('すべてのデッキをトレイに隠す', 'Hide all decks to tray')
                    }
                    onClick={() => windowAction('close-window')}
                  />
                </div>
              )}
            </div>
          </div>
        </div>
        {!toolbar && (
          <div
            className="reveal-tools"
            aria-hidden="true"
            onPointerEnter={pointAtToolbar}
            onPointerMove={pointAtToolbar}
          />
        )}
        <div
          className="drawer-zone"
          onPointerMoveCapture={(e) => {
            // After an exit the DOM missed, coming back sends no pointerenter.
            if (!drawerLeft.current) return
            drawerLeft.current = false
            enterDrawer(e)
            const edge = (e.target as Element).closest('.drawer-edge')
            if ((narrow || edge) && e.pointerType !== 'touch' && !e.buttons && !drag) setPreview(true)
          }}
          onPointerEnter={(e) => {
            drawerLeft.current = false
            enterDrawer(e)
            if (narrow && e.pointerType !== 'touch' && !e.buttons && !drag) setPreview(true)
          }}
          onFocus={(e) => {
            keepDrawer()
            if (narrow && e.target.matches(':focus-visible')) setPreview(true)
          }}
          onPointerLeave={() => {
            if (!grab?.fromRail) hideDrawerLater()
          }}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget) && !e.currentTarget.matches(':hover')) hideDrawerLater()
          }}
        >
          {!sidebar && (
            <button
              className="drawer-edge"
              aria-label={t('サイドバーを開く', 'Open sidebar')}
              aria-keyshortcuts={ariaShortcuts('sidebar', prefs.shortcuts)}
              aria-expanded={drawer}
              aria-controls="navigation"
              onPointerOver={(e) => {
                if (e.pointerType !== 'touch' && !drag) setPreview(true)
              }}
              onClick={toggleSidebar}
            />
          )}
          {drawer && (
            <aside
              ref={rail}
              id="navigation"
              className={narrow ? 'narrow' : undefined}
              aria-label={t('サイドバー', 'Sidebar')}
            >
              <div className="drawer-brand">
                <img src="mark-64.png" width={24} height={24} alt="TimelineDeck" draggable={false} />
                {!narrow && (
                  <>
                    {fullscreenButton}
                    <span className="drawer-divider" aria-hidden="true" />
                    <IconButton
                      icon={Pin}
                      aria-pressed={pinned}
                      aria-keyshortcuts={ariaShortcuts('sidebar', prefs.shortcuts)}
                      size={16}
                      label={
                        pinned
                          ? t('サイドバーを自動的に隠す', 'Auto-hide sidebar')
                          : t('サイドバーを固定', 'Pin sidebar')
                      }
                      onClick={() => {
                        // A hover preview stays wide until the pointer leaves. Pinning keeps the chosen width.
                        setPreview(pinned || preferNarrow)
                        setSidebar(!pinned)
                      }}
                    />
                    <IconButton
                      icon={preferNarrow ? ChevronsRight : ChevronsLeft}
                      size={17}
                      label={
                        preferNarrow
                          ? t('ワイド表示に切り替え', 'Show wide sidebar')
                          : t('アイコン表示に切り替え', 'Show icons only')
                      }
                      onClick={() => {
                        setPreview(preferNarrow && !pinned)
                        void change({ type: 'window', patch: { narrowSidebar: !preferNarrow } })
                      }}
                    />
                  </>
                )}
              </div>
              <div className="drawer-deck">
                {navigation === 'add' ? (
                  <button onClick={() => setNavigation('columns')}>
                    <ArrowLeft size={16} />
                    {addTitle}
                  </button>
                ) : (
                  <button
                    className="deck-select"
                    aria-expanded={navigation === 'decks'}
                    aria-label={deckTitle}
                    title={t('デッキを切り替え', 'Switch deck')}
                    onContextMenu={(e) => deckMenu(e, deck)}
                    onClick={() => {
                      if (narrow) setPreview(true)
                      setNavigation(navigation === 'decks' ? 'columns' : 'decks')
                    }}
                  >
                    <Layers size={18} />
                    {!narrow && (
                      <>
                        <span>{deckTitle}</span>
                        <ChevronDown size={16} />
                      </>
                    )}
                  </button>
                )}
              </div>
              {showingTiles && (
                <div className="tile-tools">
                  <button
                    className="reload-all"
                    title={reloadTitle}
                    aria-label={reloadTitle}
                    onClick={() => {
                      for (const c of columns) {
                        const source = sources.get(c.id)
                        if (page(source?.id ?? c.id).loading === 'waiting') continue
                        if (!source || source.leader === c.id) reload(c.id)
                      }
                    }}
                  >
                    <RefreshCw size={17} />
                    {!narrow && <span>{reloadTitle}</span>}
                  </button>
                  {!narrow && (
                    <>
                      <IconButton
                        icon={Columns3}
                        label={t('すべての列の幅を自動（均等）にする', 'Set all column widths to auto (even)')}
                        disabled={columns.every((column) => column.width === 0)}
                        onClick={() => change({ type: 'reset-widths' })}
                      />
                      <IconButton
                        icon={Rows3}
                        label={t('高さをキープしていないタイルを均等にする', 'Equalize flexible tile heights')}
                        disabled={!groups.some((g) => g.filter((t) => !fixed(t)).length > 1)}
                        onClick={() => change({ type: 'equalize' })}
                      />
                    </>
                  )}
                </div>
              )}
              {navigation === 'decks' ? (
                <nav className="rail-nav" aria-label={t('デッキ', 'Decks')}>
                  {state.decks.map((d) => {
                    const title = d.title || t('メインデッキ', 'Main deck')
                    const active = d.id === state.active
                    const opened = open.includes(d.id)
                    return (
                      <div className="deck-row" key={d.id} onContextMenu={(e) => deckMenu(e, d)}>
                        <button aria-current={active ? 'page' : undefined} onClick={() => navigate(d.id)}>
                          <span>{title}</span>
                          {active && <Check size={16} />}
                        </button>
                        {!active && (window.deck.capabilities.desktop || window.deck.capabilities.openDeck) && (
                          <IconButton
                            icon={opened ? BringToFront : AppWindow}
                            label={
                              opened
                                ? t(title + ' を前面に表示', 'Bring ' + title + ' to front')
                                : t(title + ' を別ウィンドウで開く', 'Open ' + title + ' in a new window')
                            }
                            onClick={() => navigate(d.id, true)}
                          />
                        )}
                      </div>
                    )
                  })}
                  {(window.deck.capabilities.desktop || window.deck.capabilities.openDeck) && (
                    <button
                      className="deck-on-top"
                      aria-pressed={onTop}
                      onClick={() => change({ type: 'window', patch: { alwaysOnTop: !alwaysOnTop } })}
                    >
                      <PictureInPicture2 size={16} />
                      <span>{onTopLabel}</span>
                      {onTop && <Check size={16} />}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setNavigation('columns')
                      setPanel({ mode: 'settings', page: settingsPages.decks })
                    }}
                  >
                    <SettingsIcon size={16} />
                    {t('デッキの管理', 'Manage decks')}
                  </button>
                </nav>
              ) : navigation === 'add' ? (
                <nav className="rail-nav" aria-label={addTitle}>
                  {!offline && <small>@{profile.handle}</small>}
                  <button onClick={() => setPanel({ mode: 'add', profile: profile.id, initialKind: 'search' })}>
                    <Search size={17} />
                    {t('検索', 'Search')}
                  </button>
                  {(['home', 'notifications', 'mentions', 'lists', 'bookmarks', 'messages', 'web'] as const).map(
                    (kind) => {
                      if (kind === 'web' && !window.deck.capabilities.web) return null
                      const [Icon, ja, english] = kinds[kind]
                      return (
                        <button
                          key={kind}
                          onClick={() => {
                            add(
                              kind === 'web'
                                ? makeWebTile(prefs.defaults.width, '', '', prefs.defaults.refreshSeconds)
                                : makeColumn(profile, kind, prefs.defaults),
                            )
                            setNavigation('columns')
                            if (!sidebar) setPreview(false)
                          }}
                        >
                          <Icon size={17} />
                          {t(ja, english)}
                        </button>
                      )
                    },
                  )}
                  <button className="more-columns" onClick={addPanel}>
                    <SlidersHorizontal size={17} />
                    {t('他の種類・追加位置', 'Types and placement')}
                  </button>
                </nav>
              ) : (
                <nav className="rail-nav" aria-label={t('タイル', 'Tiles')}>
                  {columns.map((c, i) => {
                    const { progress, autoStatus, kindIcon, buttons, back, away } = controls[i]
                    const selected = current?.id === c.id
                    return (
                      <div
                        key={c.id}
                        role="group"
                        className="rail-column"
                        aria-label={title(c)}
                        data-column={c.id}
                        data-group-start={!c.stack || c.stack === c.id || undefined}
                        data-stacked={!!c.stack || undefined}
                        data-moving={drag === c.id || undefined}
                        data-insert={railMarker(c)}
                        {...dragHandlers(c, true)}
                        onContextMenu={(e) => tileMenu(e, c)}
                        onDoubleClick={(e) => {
                          if (!(e.target as Element).closest('.icon')) reload(c.id)
                        }}
                      >
                        <button
                          className="rail-target"
                          title={title(c)}
                          aria-label={title(c)}
                          aria-current={selected && !guarded ? 'page' : undefined}
                          onClick={(e) => {
                            if (e.detail && dragged.current) return
                            if (away) command(c.id, 'base')
                            else if (selected) keyboard('top')
                            setExpanded('')
                            if (!sidebar) setPreview(false)
                            go(c.id, true)
                          }}
                        >
                          {kindIcon}
                          {!narrow && <span>{title(c)}</span>}
                          {numbers && !expanded && <kbd className="rail-number">{i + 1}</kbd>}
                        </button>
                        {!narrow && !closingTiles && (
                          <>
                            {back}
                            {autoStatus}
                            {buttons}
                          </>
                        )}
                        {closingTiles && (
                          <IconButton
                            className="rail-close"
                            icon={X}
                            size={16}
                            label={t('タイルを閉じる', 'Close tile')}
                            onClick={() => closeTile(c)}
                          />
                        )}
                        {progress}
                      </div>
                    )
                  })}
                </nav>
              )}
              {showingTiles && (
                <div className="tile-footer">
                  <button
                    className="add-button"
                    title={addTitle}
                    aria-label={addTitle}
                    onClick={() => {
                      if (narrow) setPreview(true)
                      setNavigation('add')
                    }}
                  >
                    <Plus size={17} />
                    {!narrow && (
                      <>
                        <span className="add-full">{addTitle}</span>
                        <span className="add-short">{t('追加', 'Add')}</span>
                        <ChevronRight size={15} />
                      </>
                    )}
                  </button>
                  {!narrow && (
                    <>
                      <span className="drawer-divider" aria-hidden="true" />
                      <IconButton
                        icon={closingTiles ? CircleCheck : CircleMinus}
                        label={closingTiles ? t('完了', 'Done') : t('タイルをまとめて閉じる', 'Close tiles')}
                        aria-pressed={closingTiles}
                        disabled={!columns.length}
                        onClick={() => setNavigation(closingTiles ? 'columns' : 'close')}
                      />
                    </>
                  )}
                </div>
              )}
              {!offline && (
                <AccountMenu
                  profiles={state.profiles}
                  current={profile}
                  select={selectAccount}
                  drawer={{
                    narrow,
                    expand: () => setPreview(true),
                    edit: (account) => setPanel({ mode: 'settings', page: settingsPages.accounts, edit: account }),
                  }}
                />
              )}
              {!offline && (
                <RateBars
                  readings={limits}
                  monitoring={info.rateMonitoring}
                  profile={profile}
                  narrow={narrow}
                  reservePercent={prefs.rateReservePercent}
                  openSettings={() =>
                    setPanel({ mode: 'settings', page: settingsPages.refresh, section: 'refresh' })
                  }
                />
              )}
              {updateReady && (
                <button
                  className="app-update"
                  title={t('アプリの更新準備ができました', 'App update ready')}
                  aria-label={t('アプリの更新を表示', 'View app update')}
                  onClick={() => setPanel({ mode: 'settings', page: settingsPages.about })}
                >
                  <RefreshCw size={16} />
                  {!narrow && t('アプリの更新', 'App update')}
                </button>
              )}
              <div className="drawer-tools">
                <button
                  title={settingsTitle}
                  aria-label={settingsTitle}
                  onClick={() => setPanel({ mode: 'settings' })}
                >
                  <SettingsIcon size={17} />
                  {!narrow && settingsTitle}
                </button>
                {!narrow && windowAction && (
                  <IconButton
                    icon={Power}
                    label={
                      info.runtime.name === 'WebView2'
                        ? t('TimelineDeck Air を終了', 'Quit TimelineDeck Air')
                        : t('TimelineDeck を終了', 'Quit TimelineDeck')
                    }
                    onClick={() => windowAction('quit')}
                  />
                )}
              </div>
            </aside>
          )}
        </div>
        <main
          ref={surface}
          data-guarded={guarded || undefined}
          data-wide-posts={prefs.widePostText || undefined}
          className={drag || incoming ? 'surface reordering' : titlesVisible ? 'surface show-head' : 'surface'}
          onPointerLeave={(e) => {
            if (titlesVisible && !drag && !pointerOver(e, '.col-head:hover')) setTitleState('hidden')
          }}
          onWheel={(e) => {
            if (expanded) return
            if (e.shiftKey || !(e.target as Element).closest('.feed,.web'))
              surface.current?.scrollBy({ left: e.deltaY })
          }}
        >
          {groups.map(stackView)}
          {!columns.length && (
            <div className="empty">
              <img src="mark-64.png" width={44} alt="" />
              <h2>{t('最初のタイルを追加', 'Add your first tile')}</h2>
              <p>{t('X の URL をここにドロップしても追加できます。', 'You can also drop an X link here.')}</p>
              <button className="primary" onClick={addPanel}>
                <Plus size={17} />
                {addTitle}
              </button>
            </div>
          )}
        </main>
        {results && !expanded && (
          <section className="quick-results" aria-label={t('検索結果', 'Search results')}>
            <header>
              <Search size={16} />
              <strong title={titleOf(results, en)}>{titleOf(results, en)}</strong>
              {state.profiles.length > 1 && <Badge profile={account(state, results.profile)} />}
              <button
                className="chip"
                onClick={() => {
                  addLink(page('quick').location || results.url, account(state, results.profile))
                  setResults(null)
                }}
              >
                <Plus size={15} />
                {t('タイルに追加', 'Add as tile')}
              </button>
              <IconButton
                icon={X}
                label={t('検索結果を閉じる', 'Close search results')}
                onClick={() => setResults(null)}
              />
            </header>
            {offline ? (
              <div className="demo-results" style={siteStyle} key={results.id} ref={feedScrollbar}>
                <DemoFeed column={results} actions={actions} posts={posts} login={login} />
              </div>
            ) : (
              guest('quick')
            )}
          </section>
        )}
        {message}
      </div>
    </UiContext.Provider>
  )
}
const root = createRoot(document.getElementById('root')!)
window.deck
  .boot()
  .then((boot) => {
    if (boot.panel) {
      window.name = 'deck-' + keyOf(boot.panel)
      document.getElementById('root')!.className = 'panel-window'
    }
    if (!boot.info.setup || !boot.info.storage || !window.deck.capabilities.storage)
      return root.render(<App boot={boot} />)
    const en = boot.state.prefs.language === 'en' || (boot.state.prefs.language === 'system' && boot.info.english)
    document.documentElement.lang = en ? 'en' : 'ja'
    document.documentElement.dataset.theme = boot.info.dark ? 'dark' : 'light'
    root.render(
      <UiContext.Provider value={{ en }}>
        <main className="setup-window">
          <header className="row">
            <img width={40} src="mark-64.png" alt="" />
            <div>
              <small>TimelineDeck</small>
              <h2>{en ? 'Storage and restore' : '保存先と設定の復元'}</h2>
            </div>
          </header>
          <StorageForm info={boot.info} cancel={() => window.close()} />
        </main>
      </UiContext.Provider>,
    )
  })
  .catch((err) => root.render(<div role="alert">{String(err)}</div>))
