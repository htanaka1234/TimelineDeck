import { overridesOf, resolveDisplay, type Overrides, type Values } from './inheritance.ts'
import { removeTiles, validStacks, type TileHeight } from './tiles.ts'
import { filtersBy, validFilter, type TimelineFilter } from './filters.ts'
import { validWord, type WordRule } from './words.ts'
import { defaultRateReservePercent, type RateReading } from './refresh.ts'

export type Theme = 'dark' | 'light' | 'system'
export type Language = 'ja' | 'en' | 'system'
export const siteFonts = {
  gothic: { ja: 'ゴシック体', en: 'Gothic', family: '"Yu Gothic", "Hiragino Sans", sans-serif' },
  mincho: { ja: '明朝体', en: 'Mincho', family: '"Yu Mincho", "Hiragino Mincho ProN", serif' },
  monospace: { ja: '等幅', en: 'Monospace', family: 'Consolas, "MS Gothic", monospace' },
}
export const snoozeTopics = {
  politics: ['政治', 'Politics'],
  sports: ['スポーツ', 'Sports'],
  business: ['ビジネス・金融', 'Business & Finance'],
  science: ['科学・テクノロジー', 'Science & Technology'],
  entertainment: ['エンターテイメント・アート', 'Entertainment & Arts'],
  ai: ['AI', 'AI'],
  gaming: ['ゲーム', 'Gaming'],
  crypto: ['暗号通貨', 'Crypto'],
  videos: ['動画', 'Videos'],
} as const
export type Topic = keyof typeof snoozeTopics

export interface Profile {
  overrides?: Overrides
  id: string
  name: string
  badge: string
  color: string
  handle: string
  // Missing values follow the default snoozed topics as they change.
  snoozedTopics?: Topic[]
  // Missing inherits General, an empty string explicitly selects the OS default.
  edge?: string
  display?: Pick<Display, 'width' | 'sidebar' | 'composer' | 'header'>
  refreshSeconds?: number
  images?: ImageOptions
  searches?: string[]
  filter?: TimelineFilter
}
export const destinations = {
  home: '/home',
  notifications: '/notifications',
  mentions: '/notifications/mentions',
  messages: '/messages',
  bookmarks: '/i/bookmarks',
  lists: '/lists',
  likes: '/likes',
  profile: '',
  media: '/media',
  explore: '/explore',
  communities: '/i/communities',
  scheduled: '/compose/post/unsent/scheduled',
  search: '/search',
  url: '',
}
export type Kind = keyof typeof destinations | 'web'
export const personal = ['lists', 'likes', 'profile', 'media']
export type ImageOptions = { shrink: boolean; blur: boolean }
export const originalImages: ImageOptions = { shrink: false, blur: false }
function validImages(value?: ImageOptions) {
  return value === undefined || (typeof value?.shrink === 'boolean' && typeof value.blur === 'boolean')
}
export interface Display {
  images?: ImageOptions
  filter?: TimelineFilter
  wordIds?: string[]
  showReposts?: boolean
  homeTab?: 'forYou' | 'following'
  width: number
  sidebar: boolean
  composer: boolean
  header: boolean
  refreshSeconds: number
}
export function filtersPosts(display: Display, hideAds: boolean) {
  return !!(
    hideAds ||
    display.showReposts === false ||
    display.wordIds?.length ||
    filtersBy(display.filter, 'regions') ||
    filtersBy(display.filter, 'languages')
  )
}
// Column is retained as an alias for the existing storage and X view APIs.
export type Column = Tile
// Which links a browsing tile takes when no other destination is chosen:
// none (normal), those opened in its deck, or those opened in any deck.
export type LinkPriority = 'normal' | 'deck' | 'all'
export interface Tile extends Display {
  overrides?: Overrides
  blockNewWindows?: boolean
  linkPriority?: Exclude<LinkPriority, 'normal'>
  stack?: string
  height?: TileHeight
  id: string
  profile: string
  kind: Kind
  url: string
  title: string
  self: boolean
}
export const deckOptionKeys = ['alwaysOnTop', 'pinSidebar', 'narrowSidebar'] as const
export type DeckOptions = Partial<Record<(typeof deckOptionKeys)[number], boolean>>
export interface Deck extends DeckOptions {
  id: string
  title: string
  primary: string
  lastPoster?: string
  columns: Column[]
}
export interface Preferences {
  theme: Theme
  sharedTimeline?: boolean
  // Unset means on. The host reads it once, before its browser starts.
  hardwareAcceleration?: boolean
  pinToolbar?: boolean
  activateOnScroll: boolean
  widePostText: boolean
  hideAds: boolean
  blockedWords?: WordRule[]
  allowedWords?: WordRule[]
  fontSize?: number
  siteFont?: keyof typeof siteFonts
  siteFontFamilies?: Partial<Record<keyof typeof siteFonts, string>>
  pageZoom?: number
  language: Language
  defaults: Display
  defaultSnoozedTopics: Topic[]
  idleMinutes: number
  rateReservePercent: number
  preferredBrowser?: 'default' | 'web'
  edge: string
  warm: boolean
  reset: boolean
  mediaViewer: boolean
  download: boolean
  prior: boolean
}
export interface State {
  profiles: Profile[]
  // Default for newly created decks. Existing decks keep their own choice.
  primary: string
  decks: Deck[]
  active: string
  // Demo mode only. Previous releases shared this list across all accounts.
  searches: string[]
  prefs: Preferences
}
export const demo: Profile = { id: 'demo', name: 'Haruto', handle: 'haru_note', badge: 'H', color: '#248bf8' }
export const defaults: Display = { width: 0, sidebar: false, composer: false, header: true, refreshSeconds: 60 }
export const initialDeckOptions = { pinSidebar: true } satisfies DeckOptions
export const initialPrefs: Preferences = {
  theme: 'dark',
  activateOnScroll: true,
  widePostText: true,
  hideAds: false,
  language: 'ja',
  defaults,
  defaultSnoozedTopics: [],
  idleMinutes: 60,
  rateReservePercent: defaultRateReservePercent,
  edge: '',
  warm: false,
  reset: false,
  mediaViewer: false,
  download: false,
  prior: false,
}

export const id = () => crypto.randomUUID()
export const validId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(v)
export const isHandle = (v: string) => /^[a-zA-Z0-9_]{1,15}$/.test(v)
export const x = 'https://x.com'
export const composeUrl = x + '/compose/post'
export function webUrl(value: string) {
  try {
    const u = new URL(value)
    if (/^https?:$/.test(u.protocol) && !u.username && !u.password) return u
  } catch {}
  return null
}
export function webAddress(value: string) {
  const address = value.trim()
  return (
    webUrl(address)?.href ??
    (!/\s/.test(address) && /^[^/:]+\.[^/:]+/u.test(address) ? webUrl('https://' + address)?.href : undefined)
  )
}
export function xUrl(text: string) {
  const raw = text.trim().replace(/^(?=(?:www\.|mobile\.)?(?:twitter|x)\.com(?:\/|$))/i, 'https://')
  const u = webUrl(raw)
  if (!u || u.port || !/^(?:www\.|mobile\.)?(?:twitter|x)\.com$/.test(u.hostname)) return ''
  u.protocol = 'https:'
  u.hostname = 'x.com'
  return u.href
}
export function shortcut(text: string) {
  return xUrl(
    text.match(/^\s*URL\s*=\s*(.+)$/im)?.[1] || text.split(/\r?\n/).find((line) => !line.startsWith('#')) || '',
  )
}
export function queryUrl(query: string, live = false) {
  return (
    x + '/search?' + new URLSearchParams({ q: query.trim(), src: 'typed_query', ...(live ? { f: 'live' } : {}) })
  )
}
export function priorQuery(handle: string, time: number) {
  return 'from:' + handle + ' include:nativeretweets until_time:' + time
}
export function savedSearch(url: string, saved: string[]) {
  const u = new URL(url)
  if (u.pathname !== '/search' || !u.searchParams.get('q')?.trim()) return saved
  u.searchParams.delete('src')
  u.hash = ''
  const key = u.href
  return [key, ...saved.filter((old) => old !== key)].slice(0, 100)
}
export function searchesFor(state: State, profile: string) {
  if (!state.profiles.length && profile === demo.id) return state.searches
  return state.profiles.find((p) => p.id === profile)?.searches ?? []
}
export function columnDisplay(state: State, column: Column): Column {
  if (column.kind === 'web') return column
  const owner = state.profiles.find((p) => p.id === column.profile)
  const base = tileDefaults(state.prefs.defaults, owner)
  const { images, filter } = resolveDisplay(base, overridesOf(column).active)
  return { ...column, images: column.images ?? images, filter: column.filter ?? filter }
}
export function snoozedTopicsOf(state: State, profile: Profile) {
  return overridesOf(profile).active.snoozedTopics ?? state.prefs.defaultSnoozedTopics
}
export function browserFor(state: State, profile?: string) {
  return state.profiles.find((p) => p.id === profile)?.edge ?? state.prefs.edge
}
export function kindOf(url: string): Exclude<Kind, 'web'> {
  const p = new URL(url).pathname.replace(/\/$/, '')
  if (p === '/i/history' || p === '/bookmarks') return 'bookmarks'
  if (/^\/i\/lists\//.test(p)) return 'lists'
  for (const [key, path] of Object.entries(destinations)) {
    if (path && (p === path || (personal.includes(key) && p.endsWith(path))))
      return key as keyof typeof destinations
  }
  return isHandle(p.slice(1)) ? 'profile' : 'url'
}
export function hasPageHeader(kind: Kind) {
  return kind !== 'url' && kind !== 'scheduled'
}
export function listId(url: string) {
  return webUrl(url)?.pathname.match(/^\/i\/lists\/(\d+)\/?$/)?.[1]
}
// These timelines can reveal newer posts without replacing the page.
export function incrementalTimeline(url: string) {
  const u = webUrl(url)
  if (!u || (u.origin !== x && u.origin !== 'https://twitter.com')) return false
  return (
    u.pathname === '/home' ||
    !!listId(url) ||
    (u.pathname === '/search' && u.searchParams.get('f') === 'live' && !!u.searchParams.get('q')?.trim())
  )
}
export function followsTimeline(url: string, refreshSeconds: number) {
  return refreshSeconds > 0 && incrementalTimeline(url)
}
export function tileDefaults(base: Display, profile?: Profile): Display {
  return profile ? resolveDisplay(base, overridesOf(profile).active) : base
}

export function makeColumn(profile: Profile, kind: Exclude<Kind, 'web'>, display: Display, value = ''): Column {
  const self = !value && personal.includes(kind)
  const url = value || x + (self ? '/' + profile.handle : '') + destinations[kind]
  if (!xUrl(url)) throw new Error('X URL')
  const { images, filter, ...initial } = tileDefaults(display, profile)
  return {
    ...initial,
    overrides: { active: {}, paused: {} },
    id: id(),
    profile: profile.id,
    kind: value ? kindOf(url) : kind,
    url: xUrl(url),
    self,
    title: '',
  }
}
export function makeWebTile(
  width: number,
  value = '',
  profile = '',
  refreshSeconds = defaults.refreshSeconds,
): Tile {
  const url = value ? webUrl(value)?.href : ''
  if (url === undefined) throw Error('Web URL')
  return {
    ...defaults,
    width,
    refreshSeconds,
    overrides: { active: {}, paused: {} },
    id: id(),
    profile,
    kind: 'web',
    url,
    title: '',
    self: false,
  }
}
export function columnUrl(column: Column, profile: Profile) {
  if (column.kind !== 'web' && column.self && personal.includes(column.kind)) {
    return isHandle(profile.handle) ? x + '/' + profile.handle + destinations[column.kind] : x + '/home'
  }
  return column.url
}
export function initialState(): State {
  const deck: Deck = {
    id: id(),
    title: '',
    primary: '',
    ...initialDeckOptions,
    columns: [
      makeColumn(demo, 'home', defaults),
      makeColumn(demo, 'notifications', defaults),
      makeColumn(demo, 'search', defaults, queryUrl('#写真部', true)),
      makeColumn(demo, 'bookmarks', defaults),
    ],
  }
  return {
    profiles: [],
    primary: '',
    decks: [deck],
    active: deck.id,
    searches: [],
    prefs: { ...initialPrefs, pinToolbar: true },
  }
}
export function move<T>(list: T[], from: number, to: number) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const next = list.slice()
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}
export function removeProfile(state: State, key: string): State {
  const profiles = state.profiles.filter((p) => p.id !== key)
  const primary = state.primary === key ? profiles[0]?.id || '' : state.primary
  const decks = state.decks.map((d) => ({
    ...d,
    primary: d.primary === key ? primary : d.primary,
    lastPoster: d.primary === key || d.lastPoster === key ? undefined : d.lastPoster,
    columns: removeTiles(d.columns, (c) => c.profile === key),
  }))
  return { ...state, profiles, primary, decks }
}
export function register(state: State, p: Profile): State {
  return {
    ...state,
    searches: [],
    profiles: [
      ...state.profiles,
      {
        ...p,
        searches: state.profiles.length ? [] : state.searches,
        ...(p.snoozedTopics && { snoozedTopics: [...p.snoozedTopics] }),
      },
    ],
    decks: state.profiles.length
      ? state.decks
      : state.decks.map((d) => ({
          ...d,
          primary: p.id,
          columns: removeTiles(d.columns, (c) => c.profile === demo.id),
        })),
    primary: state.primary || p.id,
  }
}
function validRefreshSeconds(seconds: number) {
  return Number.isInteger(seconds) && (seconds === 0 || (seconds >= 5 && seconds <= 86400))
}
function validLayout(d: NonNullable<Profile['display']>) {
  return (
    Number.isInteger(d.width) &&
    (d.width === 0 || (d.width >= 300 && d.width <= 1600)) &&
    [d.header, d.sidebar, d.composer].every((v) => typeof v === 'boolean')
  )
}
export function validDisplay(d: Display) {
  return (
    d &&
    validImages(d.images) &&
    (d.showReposts === undefined || typeof d.showReposts === 'boolean') &&
    (d.homeTab === undefined || d.homeTab === 'forYou' || d.homeTab === 'following') &&
    (d.wordIds === undefined ||
      (Array.isArray(d.wordIds) && d.wordIds.every(validId) && new Set(d.wordIds).size === d.wordIds.length)) &&
    (d.filter === undefined || validFilter(d.filter)) &&
    validLayout(d) &&
    validRefreshSeconds(d.refreshSeconds)
  )
}
function validTopics(topics: Topic[]) {
  return (
    Array.isArray(topics) &&
    new Set(topics).size === topics.length &&
    topics.every((id) => typeof id === 'string' && Object.hasOwn(snoozeTopics, id))
  )
}
function validOverrides(value?: Overrides) {
  if (value === undefined) return true
  if (!value || !value.active || !value.paused) return false
  const valid = (v: Values) =>
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).every((key) =>
      ['display', 'refreshSeconds', 'images', 'filter', 'snoozedTopics'].includes(key),
    ) &&
    (v.display === undefined || validLayout(v.display)) &&
    (v.refreshSeconds === undefined || validRefreshSeconds(v.refreshSeconds)) &&
    validImages(v.images) &&
    (v.filter === undefined || validFilter(v.filter)) &&
    (v.snoozedTopics === undefined || validTopics(v.snoozedTopics))
  return (
    valid(value.active) &&
    valid(value.paused) &&
    !Object.keys(value.active).some((k) => Object.hasOwn(value.paused, k)) &&
    (value.resume === undefined ||
      (Object.keys(value.active).length === 0 &&
        Array.isArray(value.resume) &&
        value.resume.length > 0 &&
        new Set(value.resume).size === value.resume.length &&
        value.resume.every((k) => typeof k === 'string' && Object.hasOwn(value.paused, k))))
  )
}
export function validState(s: State) {
  try {
    const seen = new Set<string>()
    const once = (k: string) => validId(k) && !seen.has(k) && !!seen.add(k)
    const has = (k: string) => s.profiles.some((p) => p.id === k)
    const pref = s.prefs
    const wordIds = new Set<string>()
    for (const list of [pref.blockedWords, pref.allowedWords]) {
      if (list === undefined) continue
      if (!Array.isArray(list) || !list.every((w) => validWord(w) && once(w.id))) return false
      for (const w of list) wordIds.add(w.id)
    }
    return (
      !!s &&
      s.profiles.every(
        (p) =>
          once(p.id) &&
          typeof p.name === 'string' &&
          typeof p.badge === 'string' &&
          /^#[a-f0-9]{6}$/i.test(p.color) &&
          typeof p.handle === 'string' &&
          (!p.handle || isHandle(p.handle)) &&
          (p.edge === undefined || typeof p.edge === 'string') &&
          (p.display === undefined || validLayout(p.display)) &&
          (p.refreshSeconds === undefined || validRefreshSeconds(p.refreshSeconds)) &&
          validOverrides(p.overrides) &&
          validImages(p.images) &&
          (p.filter === undefined || validFilter(p.filter)) &&
          (p.searches === undefined || (Array.isArray(p.searches) && p.searches.every((url) => !!xUrl(url)))) &&
          (p.snoozedTopics === undefined || validTopics(p.snoozedTopics)),
      ) &&
      (s.profiles.length ? has(s.primary) : s.primary === '') &&
      s.decks.some((d) => d.id === s.active) &&
      s.decks.every(
        (d) =>
          once(d.id) &&
          typeof d.title === 'string' &&
          deckOptionKeys.every((key) => d[key] === undefined || typeof d[key] === 'boolean') &&
          (s.profiles.length ? has(d.primary) : d.primary === '') &&
          (d.lastPoster === undefined || has(d.lastPoster)) &&
          validStacks(d.columns) &&
          d.columns.every(
            (c) =>
              once(c.id) &&
              validOverrides(c.overrides) &&
              validDisplay(c) &&
              (!c.wordIds || c.wordIds.every((key) => wordIds.has(key))) &&
              typeof c.title === 'string' &&
              typeof c.self === 'boolean' &&
              (c.kind === 'web'
                ? (c.profile === '' || has(c.profile)) &&
                  !c.self &&
                  (c.url === '' || !!webUrl(c.url)) &&
                  (c.blockNewWindows === undefined || typeof c.blockNewWindows === 'boolean') &&
                  (c.linkPriority === undefined || c.linkPriority === 'deck' || c.linkPriority === 'all')
                : c.linkPriority === undefined &&
                  Object.hasOwn(destinations, c.kind) &&
                  (s.profiles.length ? has(c.profile) : c.profile === demo.id) &&
                  !!xUrl(c.url)),
          ),
      ) &&
      s.searches.every((u) => !!xUrl(u)) &&
      validDisplay(pref.defaults) &&
      !pref.defaults.wordIds?.length &&
      (pref.sharedTimeline === undefined || typeof pref.sharedTimeline === 'boolean') &&
      (pref.hardwareAcceleration === undefined || typeof pref.hardwareAcceleration === 'boolean') &&
      (pref.pinToolbar === undefined || typeof pref.pinToolbar === 'boolean') &&
      deckOptionKeys.every((key) => !Object.hasOwn(pref, key)) &&
      (pref.fontSize === undefined ||
        (Number.isInteger(pref.fontSize) && pref.fontSize >= 12 && pref.fontSize <= 24)) &&
      (pref.siteFont === undefined ||
        (typeof pref.siteFont === 'string' && Object.hasOwn(siteFonts, pref.siteFont))) &&
      (pref.siteFontFamilies === undefined ||
        (pref.siteFontFamilies !== null &&
          typeof pref.siteFontFamilies === 'object' &&
          !Array.isArray(pref.siteFontFamilies) &&
          Object.entries(pref.siteFontFamilies).every(
            ([key, value]) => Object.hasOwn(siteFonts, key) && typeof value === 'string' && value.length <= 256,
          ))) &&
      (pref.pageZoom === undefined ||
        (Number.isInteger(pref.pageZoom) && pref.pageZoom >= 50 && pref.pageZoom <= 200)) &&
      (pref.preferredBrowser === undefined || ['default', 'web'].includes(pref.preferredBrowser)) &&
      Object.keys(initialPrefs).every(
        (k) => typeof pref[k as keyof Preferences] === typeof initialPrefs[k as keyof Preferences],
      ) &&
      ['ja', 'en', 'system'].includes(pref.language) &&
      ['light', 'dark', 'system'].includes(pref.theme) &&
      Number.isSafeInteger(pref.idleMinutes) &&
      pref.idleMinutes >= 0 &&
      Number.isInteger(pref.rateReservePercent) &&
      pref.rateReservePercent >= 0 &&
      pref.rateReservePercent <= 100 &&
      validTopics(pref.defaultSnoozedTopics)
    )
  } catch {
    return false
  }
}
export type Mode = 'column' | 'web' | 'login' | 'compose' | 'search'
export type Box = { x: number; y: number; width: number; height: number }
export type Mount = {
  sharedTimeline?: string
  sharedTiles?: { key: string; box: Mount['box'] }[]
  blockNewWindows?: boolean
  resizeLeft?: boolean
  tileNumber?: number
  snoozedTopics?: Topic[]
  key: string
  profile: string
  url: string
  mode: Mode
  display: Display
  expanded?: boolean
  box: (Box & { clip?: Box }) | null
}
export type Layout = {
  deck: string
  menu?: { x: number; y: number }
  mounts: Mount[]
  numbers: boolean
  top: number
  left: number
  en: boolean
}
export type Signal = { key: string; type: string; value?: string; profile?: string }
export type ToolbarState = { icon?: string; text?: string; background?: string; color?: string }
export type WebNavigation = {
  url: string
  back: boolean
  forward: boolean
  failed: boolean
  actions?: Record<string, ToolbarState>
}
export type Status = 'off' | 'running' | 'scroll' | 'edit' | 'away' | 'busy' | 'hover'
export type StoragePaths = { profile: string; session: string }
export type RestorePreview = {
  id: string
  file: string
  profiles: number
  decks: number
  storage: StoragePaths
}
export type BrowserChoice = { id: string; name: string; path: string }
export type Info = {
  rateMonitoring?: 'native' | 'page' | 'none'
  version: string
  runtime: { name: string; version: string }
  arch: string
  clientCaption?: boolean
  deckControls?: boolean
  hideLoadedPlaceholder?: boolean
  dark: boolean
  english: boolean
  data?: string
  settingsFile?: string
  storage?: StoragePaths
  setup?: boolean
  storageError?: boolean
  browsers?: BrowserChoice[]
  feed: boolean
  packageManager?: string
  repository?: string
}
// Broadcasts and replies can arrive out of order. Keep the highest revision.
export type Snapshot = { state: State; open: string[]; frontDeck?: string; revision: number }
export type Boot = Snapshot & {
  firstLogin?: boolean
  limits: RateReading[]
  info: Info
  idle: boolean
  maximized?: boolean
  fullscreen?: boolean
  warning?: string
  panel?: import('./panels').Panel
  avatars: Record<string, string>
  demoPosts?: import('./sample-posts').Post[]
}
export function chromeStoreId(value: string) {
  const url = webUrl(value)
  if (!url) return
  const prefix = url.origin === 'https://chrome.google.com' ? '/webstore' : ''
  if (!prefix && url.origin !== 'https://chromewebstore.google.com') return
  if (!url.pathname.startsWith(prefix + '/detail/')) return
  return url.pathname.slice(prefix.length).match(/^\/detail\/(?:[^/]+\/)?([a-p]{32})\/?$/)?.[1]
}

export type ExtensionAction = { id: string; icon?: string; popup: boolean }
export type Addon = {
  autoUpdate?: boolean
  feedback?: boolean
  webAction?: ExtensionAction
  accountActions?: Record<string, ExtensionAction>
  key: string
  name: string
  version: string
  permissions: string
  homepage?: string
  store?: string
  storeId?: string
  options: boolean
  repo?: string
  available?: string
  profiles: Record<string, boolean>
  defaultOn: boolean
  error?: string
}
export const webExtensionProfile = 'web'
export type AddonCommand = {
  action:
    | 'list'
    | 'install'
    | 'remove'
    | 'toggle'
    | 'default'
    | 'check'
    | 'update'
    | 'options'
    | 'folder'
    | 'feedback'
    | 'autoUpdate'
  key?: string
  profile?: string
  value?: boolean
}

export function reloadStatus(
  enabled: boolean,
  atBasePage: boolean,
  scroll: number,
  editing: boolean,
  busy: boolean,
  hovering = false,
): Status {
  if (!enabled) return 'off'
  if (!atBasePage) return 'away'
  if (editing) return 'edit'
  if (busy) return 'busy'
  if (scroll > 5) return 'scroll'
  return hovering ? 'hover' : 'running'
}

export type PostMenuTarget = {
  text?: string
  body?: string
  author?: string
  post?: string
  link?: string
  image?: string
}
export function postUrl(raw: string) {
  const url = webUrl(xUrl(raw))
  const path = url?.pathname.match(/^\/(?:[\w]{1,15}|i\/web)\/status\/\d+(?=\/|$)/)?.[0]
  return path ? x + path : ''
}
export function atBase(current: string, base: string) {
  const a = webUrl(current),
    b = webUrl(base)
  if (!a || !b) return false
  return (
    a.origin === b.origin &&
    a.pathname === b.pathname &&
    (a.pathname !== '/search' || ['q', 'f'].every((k) => a.searchParams.get(k) === b.searchParams.get(k)))
  )
}
export type KeyInput = {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  isComposing: boolean
}
export function keyAction(e: KeyInput, editing: boolean) {
  if (e.isComposing || e.altKey) return ''
  const key = e.key.toLowerCase()
  if (key === 'escape') return 'escape'
  if (key === 'f9') return 'sidebar'
  if (key === 'f10') return 'toolbar'
  if (key === 'f3') return 'search'
  if (e.ctrlKey || e.metaKey) {
    if (key === 'q') return 'quit'
    if (key === 'n') return 'compose'
    if (key === 'k') return 'search'
    if (key === 'p') return e.shiftKey ? 'previousProfile' : 'nextProfile'
    if (key === 'enter') return 'submit'
    if (editing) return ''
    if (key === 'home') return 'firstTile'
    if (key === 'end') return 'lastTile'
    if (/^[1-9]$/.test(key)) return key
    if (key === 'arrowright') return e.shiftKey ? 'moveRight' : 'right'
    if (key === 'arrowleft') return e.shiftKey ? 'moveLeft' : 'left'
    if (e.shiftKey && key === 'arrowup') return 'newerHead'
    if (e.shiftKey && key === 'arrowdown') return 'olderHead'
    return (
      (
        { arrowdown: 'next', arrowup: 'previous', r: 'repost', f: 'find', l: 'like', b: 'bookmark' } as Record<
          string,
          string
        >
      )[key] || ''
    )
  }
  if (editing) return ''
  return (
    ({ home: 'top', end: 'bottom', f5: 'reload', backspace: 'back', '?': 'help' } as Record<string, string>)[
      key
    ] || ''
  )
}
