import {
  clearOverride,
  overridesOf,
  resolveDisplay,
  setOverrides,
  type Overrides,
  type Values,
  type Setting,
} from '@timelinedeck/core/inheritance'
import React, { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  AtSign,
  Bell,
  Bookmark,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Globe,
  Heart,
  Home,
  Image,
  Layers,
  Link2,
  List,
  Mail,
  Plus,
  RotateCcw,
  Settings,
  Search,
  Users,
  UserRound,
  UserRoundCheck,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  defaults as initialDisplay,
  demo,
  hasPageHeader,
  originalImages,
  type ImageOptions,
  snoozeTopics,
  type Topic,
  type Column,
  type Kind,
  type Profile,
  type Display,
  type BrowserChoice,
} from '@timelinedeck/core/model'
import {
  allPosts,
  filterNames,
  filtersBy,
  showsRegions,
  updateFilter,
  type FilterField,
  type FilterScope,
  type TimelineFilter,
} from '@timelinedeck/core/filters'
import { rateBudget, type RateReading } from '@timelinedeck/core/refresh'

export const UiContext = createContext<{
  en: boolean
  avatars?: Record<string, string>
  browsers?: BrowserChoice[]
  manageAccounts?: () => void
}>({
  en: false,
})
export const useText = () => {
  const { en } = useContext(UiContext)
  return (ja: string, english: string) => (en ? english : ja)
}
export const kinds: Record<Kind, [LucideIcon, string, string]> = {
  home: [Home, 'ホーム', 'Home'],
  notifications: [Bell, '通知', 'Notifications'],
  mentions: [AtSign, 'メンション', 'Mentions'],
  search: [Search, '検索', 'Search'],
  lists: [List, 'リスト', 'Lists'],
  bookmarks: [Bookmark, 'ブックマーク', 'Bookmarks'],
  profile: [UserRound, 'プロフィール', 'Profile'],
  likes: [Heart, 'いいね', 'Likes'],
  media: [Image, 'メディア', 'Media'],
  messages: [Mail, 'メッセージ', 'Messages'],
  communities: [Users, 'コミュニティ', 'Communities'],
  explore: [Compass, '話題を検索', 'Explore'],
  scheduled: [CalendarClock, '予約投稿', 'Scheduled'],
  url: [Link2, 'X の URL', 'X URL'],
  web: [Globe, 'Webタイル', 'Web tile'],
}
export function titleOf(c: Column, en: boolean) {
  if (c.title) return c.title
  if (c.kind === 'web') return kinds.web[en ? 2 : 1]
  if (c.kind === 'home' && c.homeTab === 'following') return en ? 'Home · Following' : 'ホーム（フォロー中）'
  const u = new URL(c.url)
  if (c.kind === 'search' && u.searchParams.get('q')) return u.searchParams.get('q')!
  if (c.kind === 'profile' && !c.self) return '@' + u.pathname.slice(1)
  if (c.kind === 'url') return u.pathname
  return kinds[c.kind][en ? 2 : 1]
}
export function IconButton({
  icon: Icon,
  label,
  size = 18,
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; icon: LucideIcon; size?: number }) {
  return (
    <button type="button" className={'icon ' + className} title={label} aria-label={label} {...rest}>
      <Icon size={size} />
    </button>
  )
}
export function Badge({ profile: p }: { profile: Profile }) {
  const { avatars } = useContext(UiContext)
  const src = p.id === demo.id ? 'assets/user.jpg' : avatars?.[p.id + '/' + p.handle]
  return src ? (
    <img className="badge" alt="" title={p.name} src={src} draggable={false} />
  ) : (
    <span className="badge" style={{ background: p.color }} title={p.name}>
      {p.badge || p.name.slice(0, 1)}
    </span>
  )
}

// Separate X operations have independent reset windows, even within Home.
const rateKinds: Record<string, Kind> = {
  HomeTimeline: 'home',
  HomeLatestTimeline: 'home',
  SearchTimeline: 'search',
  ListLatestTweetsTimeline: 'lists',
  NotificationsTimeline: 'notifications',
  NotificationsAll: 'notifications',
  NotificationsAllTimeline: 'notifications',
  NotificationsMentions: 'mentions',
  NotificationsMentionsTimeline: 'mentions',
  Bookmarks: 'bookmarks',
  Likes: 'likes',
  UserTweets: 'profile',
  UserTweetsAndReplies: 'profile',
  UserMedia: 'media',
  CommunityTweetsTimeline: 'communities',
  ExplorePageTimeline: 'explore',
}
export function RateBars({
  monitoring,
  readings,
  profile,
  narrow,
  reservePercent,
  openSettings,
}: {
  openSettings: () => void
  monitoring?: 'native' | 'page' | 'none'
  readings: RateReading[]
  profile: Profile
  narrow: boolean
  reservePercent: number
}) {
  const t = useText()
  const [, tick] = useState(0)
  const now = Date.now()
  const operations = Object.keys(rateKinds)
  const active = readings
    .filter((r) => r.profile === profile.id && r.reset > now && Object.hasOwn(rateKinds, r.operation))
    .sort((a, b) => operations.indexOf(a.operation) - operations.indexOf(b.operation))
  const running = active.length > 0
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [running])
  if (!running && monitoring && monitoring !== 'native') {
    const label = t('レート制限の残り回数は不明です', 'Remaining requests unknown')
    return (
      <button className="rate-bars" title={label} aria-label={label} onClick={openSettings}>
        {narrow ? '?' : label}
      </button>
    )
  }
  if (!running) return null
  const title = t('レート制限の残り回数', 'Rate limits and remaining requests')
  return (
    <section className="rate-bars" aria-label={title + ' @' + profile.handle} onClick={openSettings}>
      {!narrow && <small>{t('レート制限 · 自動更新の残り', 'Rate limits · auto refresh')}</small>}
      {active.map(({ operation, limit, remaining, reset, windowStart }) => {
        const [kindIcon, ja, en] = kinds[rateKinds[operation]]
        const Icon = operation === 'HomeLatestTimeline' ? UserRoundCheck : kindIcon
        const label =
          operation === 'HomeTimeline'
            ? t('おすすめ', 'For you')
            : operation === 'HomeLatestTimeline'
              ? t('フォロー中', 'Following')
              : operation === 'UserTweetsAndReplies'
                ? t('返信', 'Replies')
                : t(ja, en)
        const { reserved, capacity, available } = rateBudget(limit, remaining, reservePercent)
        const count = available + ' / ' + capacity
        const details =
          t('自動更新 ', 'Auto refresh ') +
          count +
          t(' · 手動用 ', ' · Manual reserve ') +
          reserved +
          t(' · 全体 ', ' · Total ') +
          remaining +
          ' / ' +
          limit
        const duration = Math.max(1, reset - windowStart)
        const left = Math.min(duration, reset - now)
        const fraction = left / duration
        const seconds = Math.ceil(left / 1000)
        const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
        const until = label + t('のリセットまで', ' resets in')
        const showAutoMarker = reserved > 0 && capacity > 0
        const hint =
          label +
          ' · ' +
          details +
          t(' · リセットまで ', ' · Resets in ') +
          time +
          ' (' +
          new Date(reset).toLocaleTimeString() +
          ')' +
          (showAutoMarker
            ? t(
                '\n目盛りはリセットまでの残り時間の目安です（太線は全体、細線は自動更新用）。',
                '\nTicks show time left until reset (bold: total, thin: auto refresh)',
              )
            : '')
        const scale = {
          '--reserved': (reserved / limit) * 100 + '%',
          '--remaining': (remaining / limit) * 100 + '%',
        } as React.CSSProperties
        const action = (
          <button
            className="icon rate-settings"
            aria-label={
              label +
              t('のレート制限から自動更新の設定を開く', ' · Open timeline auto refresh settings')
            }
          >
            <Icon size={narrow ? 14 : 13} aria-hidden />
          </button>
        )
        const markers = (
          <>
            {showAutoMarker && (
              <span
                className="reset-marker auto-marker"
                aria-hidden
                style={{ '--time-left': (reserved + capacity * fraction) / limit } as React.CSSProperties}
              />
            )}
            <span
              className="reset-marker"
              role="progressbar"
              aria-label={until}
              aria-valuemin={0}
              aria-valuemax={Math.ceil(duration / 1000)}
              aria-valuenow={seconds}
              aria-valuetext={time}
              style={{ '--time-left': fraction } as React.CSSProperties}
            />
          </>
        )
        if (narrow)
          return (
            <div className="rate-rings" key={operation} title={hint} style={scale}>
              <div
                className="rate-ring"
                role="meter"
                aria-label={label}
                aria-valuemin={0}
                aria-valuemax={limit}
                aria-valuenow={remaining}
                aria-valuetext={details}
              />
              {action}
              {markers}
            </div>
          )
        return (
          <div key={operation} className="rate-row" title={hint}>
            {action}
            <span>{label}</span>
            <div className="rate-tracks" style={scale}>
              <progress aria-label={label} aria-valuetext={details} value={remaining} max={limit} />
              {markers}
            </div>
            <div className="rate-values">
              <span>{count}</span>
              <span className="reset-time">{time}</span>
            </div>
          </div>
        )
      })}
    </section>
  )
}

export function AccountOption({
  profile,
  checked,
  select,
  defaultLabel,
}: {
  profile: Profile
  checked: boolean
  select: (id: string) => void
  defaultLabel?: string
}) {
  return (
    <button
      type="button"
      className="account-option"
      {...(defaultLabel
        ? { 'aria-pressed': checked }
        : { role: 'menuitemradio', 'aria-checked': checked, tabIndex: -1 })}
      onClick={() => select(profile.id)}
    >
      <Badge profile={profile} />
      <span>
        {profile.name}
        {profile.handle && profile.name !== '@' + profile.handle && <small>@{profile.handle}</small>}
      </span>
      {checked && <Check size={16} />}
      {checked && defaultLabel}
    </button>
  )
}

export function AccountMenu({
  profiles,
  current,
  select,
  drawer,
}: {
  profiles: Profile[]
  current: Profile | undefined
  select: (id: string) => void
  drawer?: {
    narrow: boolean
    expand: () => void
    edit: (profile: Profile) => void
  }
}) {
  const t = useText()
  const { manageAccounts } = useContext(UiContext)
  const narrow = drawer?.narrow
  const label = drawer ? t('アカウント', 'Accounts') : t('アカウント', 'Account')
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (narrow) setOpen(false)
    else if (open) {
      const selector = current ? '[aria-checked=true]' : 'button'
      menu.current?.querySelector<HTMLButtonElement>(selector)?.focus()
      menu.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [open, narrow])
  useEffect(() => {
    if (!open) return
    const dismiss = () => setOpen(false)
    window.addEventListener('blur', dismiss)
    return () => window.removeEventListener('blur', dismiss)
  }, [open])
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  function keydown(e: React.KeyboardEvent) {
    if (!open) return
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
      return
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const buttons = Array.from(menu.current!.querySelectorAll('button'))
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
    buttons[e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : next].focus()
  }
  return (
    <div
      className={drawer ? 'account-switcher' : 'profile-select'}
      onKeyDown={keydown}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        type="button"
        className={drawer ? 'drawer-account' : 'profile-trigger'}
        ref={trigger}
        aria-label={label}
        aria-description={current?.name}
        aria-haspopup="menu"
        aria-expanded={open}
        title={current?.name}
        onClick={() => {
          if (narrow) drawer.expand()
          setOpen(!open)
        }}
      >
        {current && <Badge profile={current} />}
        {!narrow && (
          <>
            <span>{current?.name ?? t('アカウントを選択', 'Select account')}</span>
            {drawer ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </>
        )}
      </button>
      {open && (
        <div
          className="account-menu"
          ref={menu}
          role="menu"
          aria-labelledby={drawer ? 'deck-account-heading' : undefined}
          aria-label={drawer ? undefined : label}
          tabIndex={-1}
          onClick={(e) => {
            if ((e.target as Element).closest('button')) close()
          }}
        >
          {drawer && (
            <small id="deck-account-heading">
              {t('このデッキのメインアカウント', 'Primary account for this deck')}
            </small>
          )}
          <div className="account-list">
            {profiles.map((p) => (
              <div className="account-row" key={p.id}>
                <AccountOption profile={p} checked={p.id === current?.id} select={select} />
                {drawer && (
                  <IconButton
                    role="menuitem"
                    icon={Settings}
                    size={16}
                    label={t(p.name + ' の設定', 'Settings for ' + p.name)}
                    tabIndex={-1}
                    onClick={() => drawer.edit(p)}
                  />
                )}
              </div>
            ))}
          </div>
          <button type="button" role="menuitem" tabIndex={-1} onClick={manageAccounts}>
            <Users size={17} />
            {t('アカウントの管理', 'Manage accounts')}
          </button>
        </div>
      )}
    </div>
  )
}

export function Profiles({
  items,
  value,
  change,
}: {
  items: Profile[]
  value: string
  change: (id: string) => void
}) {
  const current = items.length ? items.find((p) => p.id === value) : demo
  return (
    <AccountMenu
      profiles={items.length ? items : [demo]}
      current={current}
      select={(id) => {
        if (id !== current?.id) change(id)
      }}
    />
  )
}
export function Modal({
  title,
  headingAction,
  close,
  children,
  footer,
  className = '',
}: {
  title: React.ReactNode
  headingAction?: React.ReactNode
  close: () => void
  children: React.ReactNode
  footer?: React.ReactNode
  className?: string
}) {
  const t = useText()
  return (
    <dialog open aria-label={typeof title === 'string' ? title : undefined} className={className}>
      <header className="modal-head">
        <h2>{title}</h2>
        {headingAction}
        <IconButton icon={X} label={t('閉じる', 'Close')} onClick={close} />
      </header>
      <div className="modal-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  )
}
export function Switch({
  id,
  label,
  checked,
  change,
  detail,
  disabled,
}: {
  label: string
  checked: boolean
  id?: string
  change: (v: boolean) => void
  detail?: string
  disabled?: boolean
}) {
  return (
    <label className="line">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        id={id}
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  )
}
// Keeps what is being typed. Enter or leaving the field saves it. An empty field returns to the saved value.
function useDraft(saved: string, commit: (text: string) => void) {
  const [draft, setDraft] = useState<string>()
  // Enter saves and then the field also loses the focus, so the draft must not be read twice.
  const pending = useRef<string>(undefined)
  function type(text: string | undefined) {
    pending.current = text
    setDraft(text)
  }
  function finish() {
    const text = pending.current?.trim()
    if (pending.current === undefined) return
    type(undefined)
    if (text && text !== saved) commit(text)
  }
  return {
    value: draft ?? saved,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => type(e.target.value),
    onBlur: finish,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
      e.preventDefault()
      finish()
    },
  }
}

export function TextField({
  value,
  change,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value'> & {
  value: string
  change: (text: string) => void
}) {
  return <input {...rest} {...useDraft(value, change)} />
}

export function NumberField({
  value,
  min,
  max,
  step = 1,
  change,
  initial,
  ...rest
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'min' | 'max' | 'step'> & {
  // Undefined shows an empty field.
  value?: number
  min: number
  max?: number
  step?: number
  change: (value: number) => void
  // The default. A button returns to it while the value differs.
  initial?: number
}) {
  const t = useText()
  const [failed, setFailed] = useState(false)
  const input = useDraft(value === undefined ? '' : String(value), (text) => {
    const number = Number(text)
    const valid =
      Number.isFinite(number) &&
      number >= min &&
      (max === undefined || number <= max) &&
      (!Number.isInteger(step) || Number.isSafeInteger(number))
    setFailed(!valid)
    if (valid) change(number)
  })
  const range =
    max === undefined
      ? t(`${min} 以上の数で指定してください`, `Enter ${min} or more`)
      : t(`${min}〜${max} の範囲で指定してください`, `Enter a value from ${min} to ${max}`)
  return (
    <span className="number-field">
      <span className="row">
        {initial !== undefined && value !== initial && (
          <IconButton
            icon={RotateCcw}
            size={15}
            label={t(`標準（${initial}）に戻す`, `Reset to ${initial}`)}
            onClick={() => {
              setFailed(false)
              change(initial)
            }}
          />
        )}
        <input
          {...rest}
          type="number"
          min={min}
          max={max}
          step={step}
          aria-invalid={failed || undefined}
          {...input}
          onChange={(e) => {
            setFailed(false)
            input.onChange(e)
          }}
        />
      </span>
      {failed && (
        <small role="alert" className="error">
          {range}
          {t('。元の値に戻しました。', '. The previous value was kept.')}
        </small>
      )}
    </span>
  )
}

// The picker reports every color under the pointer. Save only the one it closes with.
function ColorField({ value, change }: { value: string; change: (color: string) => void }) {
  const [draft, setDraft] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const save = useRef(change)
  save.current = change
  useEffect(() => {
    const element = input.current!
    const finish = () => {
      setDraft(undefined)
      save.current(element.value)
    }
    element.addEventListener('change', finish)
    return () => element.removeEventListener('change', finish)
  }, [])
  return <input ref={input} type="color" value={draft ?? value} onChange={(e) => setDraft(e.target.value)} />
}

export type LocalSettings = {
  values: Overrides
  save: (values: Overrides) => void
  level: 'account' | 'tile'
  // What the tile's account changes. The rest comes from the global defaults.
  account?: Values
}
export function updateLocal(local: LocalSettings, patch: Values) {
  local.save(setOverrides(local.values, patch))
}

function OverrideSection({
  className,
  local,
  field,
  label,
  children,
}: {
  local?: LocalSettings
  className?: string
  field: Setting
  label: string
  children: React.ReactNode
}) {
  const t = useText()
  const changed = local?.values.active[field] !== undefined
  const [previous, setPrevious] = useState<Values>()
  return (
    <section className={className} data-setting={field} aria-label={label}>
      <div className="override-heading">
        <h3>{label}</h3>
        {local && (
          <div className="override-state" data-changed={changed || undefined}>
            <span>
              {changed
                ? local.level === 'tile'
                  ? t('このタイルで変更済み', 'Changed for this tile')
                  : t('このアカウントで変更済み', 'Changed for this account')
                : local.account?.[field] !== undefined
                  ? t('アカウントの既定値を使用中', 'Using account defaults')
                  : t('全体の既定値を使用中', 'Using global defaults')}
            </span>
            {changed ? (
              <button
                type="button"
                className="link"
                aria-label={label + t('を既定に戻す', ': reset to default')}
                onClick={() => {
                  setPrevious({ [field]: local.values.active[field] })
                  local.save(clearOverride(local.values, field))
                }}
              >
                {t('既定に戻す', 'Reset')}
              </button>
            ) : (
              previous && (
                <button
                  type="button"
                  className="link"
                  aria-label={label + t('を元に戻す', ': undo reset')}
                  onClick={() => updateLocal(local, previous)}
                >
                  {t('元に戻す', 'Undo')}
                </button>
              )
            )}
          </div>
        )}
      </div>
      {children}
    </section>
  )
}

export function DisplayFields({
  value: v,
  set,
  local,
  kind,
  defaults = false,
}: {
  value: Display
  set: (v: Display) => void
  local?: LocalSettings
  // Without a kind, show every option (new column defaults).
  kind?: Kind
  defaults?: boolean
}) {
  const t = useText()
  const widthId = useId()
  return (
    <>
      <OverrideSection local={local} field="display" label={t('表示', 'Display')}>
        {local && kind !== 'web' && (
          <small>
            {t(
              '列の幅、X のサイドバー、ホームの投稿ボックス、ページヘッダーはまとめて保存されます。どれか 1 つを変更すると、4 項目すべてに上位の既定値が反映されなくなります。',
              'Changing the width, X sidebar, home composer or page header overrides the defaults for all four settings.',
            )}
          </small>
        )}
        <div className="line">
          <label htmlFor={widthId}>{t('列の幅（px）', 'Column width (px)')}</label>
          <div className="row">
            <button
              type="button"
              className={!v.width ? 'chip on' : 'chip'}
              onClick={() => v.width && set({ ...v, width: 0 })}
            >
              {t('自動', 'Auto')}
            </button>
            <NumberField
              id={widthId}
              className="column-width"
              min={300}
              max={1600}
              placeholder="300–1600"
              value={v.width || undefined}
              change={(width) => set({ ...v, width })}
            />
          </div>
        </div>
        {kind !== 'web' && (
          <>
            {(['sidebar', 'composer', 'header'] as const).map((field) => {
              if (field === 'composer' && kind && kind !== 'home') return null
              if (field === 'header' && kind && !hasPageHeader(kind)) return null
              const label = {
                sidebar: t('X のサイドバー', 'X sidebar'),
                composer: t('ホームの投稿ボックス', 'Inline home composer'),
                header: t('X のページヘッダー', 'X page header'),
              }[field]
              return (
                <Switch
                  key={field}
                  label={label}
                  checked={v[field]}
                  detail={
                    field === 'composer' && !kind
                      ? t('ホームのタイルだけに表示します', 'Shown only in Home tiles')
                      : undefined
                  }
                  change={(value) => set({ ...v, [field]: value })}
                />
              )
            })}
          </>
        )}
      </OverrideSection>
      {kind !== 'web' && !defaults && (
        <Switch
          label={t('リポストを表示', 'Show reposts')}
          detail={t('オフでも引用ポストは表示します', 'Quote posts are still shown when off')}
          checked={v.showReposts !== false}
          change={(showReposts) => set({ ...v, showReposts })}
        />
      )}
    </>
  )
}
export function RefreshInterval({
  local,
  value,
  change,
  defaults = false,
  notifications = false,
  web = false,
}: {
  value: number
  local?: LocalSettings
  change: (seconds: number) => void
  defaults?: boolean
  notifications?: boolean
  web?: boolean
}) {
  const t = useText()
  // Turning refresh back on continues with the last interval.
  const last = useRef(value || initialDisplay.refreshSeconds)
  if (value) last.current = value
  return (
    <OverrideSection
      local={notifications ? undefined : local}
      field="refreshSeconds"
      label={t('自動更新', 'Auto refresh')}
    >
      {notifications ? (
        <p className="hint">
          {t(
            '通知は未読数が増えると自動で再読み込みします。先頭の通知が表示されると既読になります。',
            'Notifications reload when the unread count increases. Viewing the first notification marks them as read.',
          )}
        </p>
      ) : (
        <>
          <Switch
            label={t('自動更新する', 'Refresh automatically')}
            detail={
              defaults
                ? undefined
                : web
                  ? t(
                      '表示中のページを再読み込みします。タイルの非表示時や離席時は一時停止します。',
                      'Reloads the current page. Pauses when the tile is hidden or the app is idle.',
                    )
                  : t(
                      '過去のポストを読んでいる間は、先頭に戻るまで一時停止します。タイルにポインターを置いたときや文字入力中も停止します。',
                      'Pauses while you read older posts until you return to the top. Hovering over the tile or typing also pauses refresh.',
                    )
            }
            checked={value > 0}
            change={(on) => change(on ? last.current : 0)}
          />
          {value > 0 && (
            <div className="line">
              <label htmlFor="refresh-seconds">
                {t('更新間隔（秒）', 'Refresh interval (seconds)')}
                <small>5〜86400</small>
              </label>
              <NumberField
                id="refresh-seconds"
                min={5}
                max={86400}
                value={value}
                change={change}
                initial={defaults && !local ? initialDisplay.refreshSeconds : undefined}
              />
            </div>
          )}
        </>
      )}
    </OverrideSection>
  )
}
function FilterChoices({
  field,
  scope,
  limit,
  selected,
  set,
}: {
  field: FilterField
  scope: FilterScope
  limit?: string[]
  selected: string[]
  set: (next: string[]) => void
}) {
  const { en } = useContext(UiContext)
  const t = useText()
  const [query, search] = useState('')
  useEffect(() => search(''), [scope])
  const [open, expand] = useState(false)
  const regions = field === 'regions'
  const title = regions ? t('国・地域', 'Countries and regions') : t('ポストの言語', 'Post languages')
  const names = filterNames(field, en)
  const caption =
    selected
      .slice(0, 3)
      .map((code) => names.get(code))
      .join(t('、', ', ')) + (selected.length > 3 ? ' +' + (selected.length - 3) : '')
  const choices = React.useMemo(() => {
    const first = regions
      ? ['JP', 'US', 'unknown', 'TW', 'KR', 'CN', 'eap']
      : ['ja', 'en', 'unknown', 'zh', 'ko', 'es']
    const collator = new Intl.Collator(en ? 'en' : 'ja')
    return first.concat(
      [...names.keys()]
        .filter((k) => !first.includes(k))
        .sort((a, b) => collator.compare(names.get(a)!, names.get(b)!)),
    )
  }, [names, regions, en])
  const needle = query.trim().toLowerCase()
  const alternatives = needle ? filterNames(field, !en) : undefined
  const matches = choices.filter(
    (code) =>
      (!limit?.length || limit.includes(code)) &&
      (!needle ||
        code.toLowerCase() === needle ||
        names.get(code)?.toLowerCase().includes(needle) ||
        alternatives?.get(code)?.toLowerCase().includes(needle)),
  )
  return (
    <details className="filter-choices" onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>
        <strong>{title}</strong>
        <span>
          {caption || (limit?.length ? t('タイムライン全体と同じ', 'Same as timeline') : t('すべて', 'All'))}
        </span>
      </summary>
      {open && (
        <>
          <div className="row">
            <input
              type="search"
              className="grow"
              value={query}
              placeholder={t('候補を検索', 'Find options')}
              aria-label={title + t('を検索', ' search')}
              onChange={(e) => search(e.target.value)}
            />
            <button className="link" type="button" disabled={!selected.length} onClick={() => set([])}>
              {t('指定を解除', 'Clear selection')}
            </button>
          </div>
          <div role="group" aria-label={title} className="filter-grid">
            {!matches.length && <small>{t('該当する候補はありません', 'No matches')}</small>}
            {matches.map((code) => (
              <label key={code}>
                <input
                  type="checkbox"
                  checked={selected.includes(code)}
                  onChange={(e) =>
                    set(e.target.checked ? [...selected, code] : selected.filter((key) => key !== code))
                  }
                />
                {names.get(code)}
              </label>
            ))}
          </div>
        </>
      )}
    </details>
  )
}

export type SettingLevel = 'default' | 'account' | 'column'

export function ImageFields({
  value = originalImages,
  set,
  level,
  local,
}: {
  value?: ImageOptions
  set?: (options: ImageOptions) => void
  level: SettingLevel
  local?: LocalSettings
}) {
  const t = useText()
  const title =
    level === 'column' ? t('添付画像', 'Attached images') : t('添付画像の既定値', 'Default attached images')
  return (
    <OverrideSection local={local} className="image-settings" field="images" label={title}>
      <Switch
        label={t('画像を縮小', 'Shrink images')}
        detail={t(
          '画像、動画、リンク先のサムネイルを縮小します。画像が1枚なら中央に、3～4枚なら横一列に表示します。',
          'Shrink photo, video and link thumbnails. Center single photos and arrange three or four photos in one row.',
        )}
        checked={value.shrink}
        change={(shrink) =>
          local ? updateLocal(local, { images: { ...value, shrink } }) : set?.({ ...value, shrink })
        }
      />
      <Switch
        label={t('画像をぼかす', 'Blur images')}
        detail={t('拡大すると元の画像を表示します。', 'Open an image to see it clearly.')}
        checked={value.blur}
        change={(blur) => (local ? updateLocal(local, { images: { ...value, blur } }) : set?.({ ...value, blur }))}
      />
    </OverrideSection>
  )
}

export function FilterFields({
  value = allPosts,
  set,
  level,
  local,
}: {
  value?: TimelineFilter
  set?: (v: TimelineFilter) => void
  level: SettingLevel
  local?: LocalSettings
}) {
  const t = useText()
  const [scope, setScope] = useState<FilterScope>('timeline')
  const general = scope === 'timeline'
  const saveFilter = (filter: TimelineFilter) => (local ? updateLocal(local, { filter }) : set?.(filter))
  const selected = general ? value : value[scope]
  const title =
    level === 'column'
      ? t('国・地域と言語', 'Regions and languages')
      : t('国・地域と言語の既定値', 'Default regions and languages')
  return (
    <OverrideSection local={local} className="timeline-filter" field="filter" label={title}>
      <div className="filter-scopes" role="group" aria-label={t('絞り込みの対象', 'Filter by post type')}>
        {(['timeline', 'quotes', 'replies'] as const).map((key, i) => (
          <button key={key} type="button" aria-pressed={scope === key} onClick={() => setScope(key)}>
            {[t('タイムライン全体', 'Timeline'), t('引用', 'Quotes'), t('リプライ', 'Replies')][i]}
          </button>
        ))}
      </div>
      <Switch
        label={t('投稿者の国・地域を表示', 'Show author country or region')}
        checked={selected?.showRegion ?? value.showRegion}
        change={(showRegion) => saveFilter(updateFilter(value, scope, { showRegion }))}
      />
      {(showsRegions(value) || filtersBy(value, 'regions')) && (
        <p className="hint" role="note">
          {t(
            '国・地域の確認には X の追加の読み込みが必要です。表示が遅れ、対象が多いほど X の利用制限を受けやすくなります。確認できない場合は「不明」になります。',
            'Checking regions needs extra requests to X. Posts can appear late, and a wide scope makes X’s rate limits more likely. Unavailable values count as Unknown.',
          )}
        </p>
      )}
      <p className="hint">
        {general
          ? t(
              '未指定ならすべて表示します。選択は引用とリプライにも適用します。',
              'Empty lists show everything. Selections also apply to quotes and replies.',
            )
          : scope === 'quotes'
            ? t(
                '引用した人の国・地域と本文の言語で絞り込みます。未指定ならタイムライン全体と同じです。',
                'Filter by the quoting author and their text. Empty lists use the timeline settings.',
              )
            : t(
                '返信した人の国・地域と返信の言語で絞り込みます。未指定ならタイムライン全体と同じです。',
                'Filter by the replying author and their text. Empty lists use the timeline settings.',
              )}
      </p>
      {(['regions', 'languages'] as const).map((field) => (
        <FilterChoices
          field={field}
          key={field}
          scope={scope}
          selected={selected?.[field] ?? []}
          limit={general ? undefined : value[field]}
          set={(codes) => saveFilter(updateFilter(value, scope, { [field]: codes }))}
        />
      ))}
    </OverrideSection>
  )
}
export function SnoozeTopics({
  value,
  set,
  local,
}: {
  value: Topic[]
  set?: (topics: Topic[]) => void
  local?: LocalSettings
}) {
  const t = useText()
  return (
    <OverrideSection
      local={local}
      label={
        local
          ? t('スヌーズするトピック', 'Snoozed topics')
          : t('スヌーズするトピックの既定値', 'Default snoozed topics')
      }
      field="snoozedTopics"
      className="snooze"
    >
      <p className="hint">
        {t(
          '選んだトピックを X の「おすすめ」から一時的に隠します。スヌーズはアカウント全体に適用されます。ホームタイルの表示中に期限を確認し、期限切れのスヌーズを自動で更新します。チェックを外すと次回から更新しません。',
          'Snoozing hides topics in For you across your X account. While a Home tile is visible, the app renews expired snoozes. Uncheck a topic to stop renewals. Active snoozes last until they expire.',
        )}
      </p>
      <div className="topics">
        {(Object.keys(snoozeTopics) as Topic[]).map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={value.includes(id)}
              onChange={(e) => {
                const snoozedTopics = e.target.checked ? [...value, id] : value.filter((topic) => topic !== id)
                if (local) updateLocal(local, { snoozedTopics })
                else set?.(snoozedTopics)
              }}
            />
            {t(snoozeTopics[id][0], snoozeTopics[id][1])}
          </label>
        ))}
      </div>
    </OverrideSection>
  )
}

export function BrowserSelect({
  value,
  change,
  inherit = false,
}: {
  value?: string
  change: (v: string) => void
  inherit?: boolean
}) {
  const t = useText()
  const { browsers } = useContext(UiContext)
  const [failed, setFailed] = useState(false)
  const selected = browsers?.find((b) => b.id === value)
  const name = t('外部ブラウザの種類', 'External browser app')
  const browse = async () => {
    setFailed(false)
    try {
      const id = await window.deck.capabilities.browser!.pickBrowser()
      if (id) change(id)
    } catch {
      setFailed(true)
    }
  }
  if (!window.deck.capabilities.browser && !browsers) return null
  return (
    <div className="line browser-choice">
      <span>{name}</span>
      <div>
        <div className="row">
          <select
            aria-label={name}
            title={selected?.path}
            value={value ?? 'inherit'}
            onChange={(e) => {
              setFailed(false)
              change(e.target.value)
            }}
          >
            {inherit && (
              <option value="inherit">{t('全体のリンク設定と同じ', 'Default (Links settings)')}</option>
            )}
            <option value="">{t('システム既定', 'System default')}</option>
            {value && !selected && (
              <option value={value} disabled>
                {t('見つかりません（システム既定を使用）', 'Unavailable (using system default)')}
              </option>
            )}
            {browsers?.map((b) => (
              <option key={b.id} value={b.id} title={b.path}>
                {b.name}
              </option>
            ))}
          </select>
          {browsers && window.deck.capabilities.browser && (
            <button
              type="button"
              className="secondary"
              onClick={browse}
              title={t('ブラウザの実行ファイル（.exe）を選択', 'Choose a browser executable (.exe)')}
            >
              {t('参照…', 'Browse…')}
            </button>
          )}
        </div>
        {failed && (
          <small role="alert">
            {t('選んだファイルをブラウザとして登録できませんでした。', 'Could not register this browser executable.')}
          </small>
        )}
      </div>
    </div>
  )
}

export type ProfileDestination = 'column' | 'deck'

export function ProfileActions({
  setup,
  valid,
  save,
}: {
  setup?: boolean
  valid: boolean
  save: (next?: ProfileDestination) => Promise<void>
}) {
  const t = useText()
  const [saving, setSaving] = useState(false)
  async function finish(next?: ProfileDestination) {
    if (saving || !valid) return
    setSaving(true)
    try {
      await save(next)
    } finally {
      setSaving(false)
    }
  }
  return (
    <>
      <button className="secondary" disabled={saving || !valid} onClick={() => finish('deck')}>
        <Layers size={16} />
        {setup ? t('設定を完了してデッキを作成', 'Finish and create a deck') : t('デッキを作成', 'Create a deck')}
      </button>
      <button className="secondary" disabled={saving || !valid} onClick={() => finish('column')}>
        <Plus size={16} />
        {setup ? t('設定を完了してタイルを追加', 'Finish and add a tile') : t('タイルを追加', 'Add a tile')}
      </button>
      {setup && (
        <button className="primary" disabled={saving || !valid} onClick={() => finish()}>
          <Check size={16} />
          {t('設定を完了', 'Finish setup')}
        </button>
      )}
    </>
  )
}

export function ProfileFields({
  value: p,
  set,
  setup,
}: {
  value: Profile
  set: (v: Profile) => void
  setup?: { defaults: Display; topics: Topic[] }
}) {
  const t = useText()
  const local: LocalSettings = {
    level: 'account',
    values: overridesOf(p),
    save: (overrides) => set({ ...p, overrides }),
  }
  const effective = setup && resolveDisplay(setup.defaults, local.values.active)
  return (
    <>
      <label className="field">
        {t('表示名', 'Display name')}
        <TextField maxLength={48} value={p.name} change={(name) => set({ ...p, name })} />
      </label>
      <div className="line">
        <Badge profile={p} />
        <label className="row">
          {t('代替アイコンの文字', 'Fallback icon text')}
          <TextField maxLength={3} className="short" value={p.badge} change={(badge) => set({ ...p, badge })} />
        </label>
        <label className="row">
          {t('代替アイコンの背景色', 'Fallback icon background')}
          <ColorField value={p.color} change={(color) => set({ ...p, color })} />
        </label>
      </div>
      <small>
        {t(
          'X のプロフィール画像を表示できないときに、この文字と背景色を使います。',
          'The icon uses this text and background color when the X profile photo is unavailable.',
        )}
      </small>
      <BrowserSelect inherit value={p.edge} change={(v) => set({ ...p, edge: v === 'inherit' ? undefined : v })} />
      {setup && (
        <>
          <SnoozeTopics local={local} value={local.values.active.snoozedTopics ?? setup.topics} />
          <ImageFields level="account" local={local} value={effective?.images} />
          <FilterFields level="account" local={local} value={effective?.filter} />
        </>
      )}
    </>
  )
}
