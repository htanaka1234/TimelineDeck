import React, { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AtSign,
  Bell,
  Bookmark,
  CalendarClock,
  Check,
  ChevronUp,
  Compass,
  Heart,
  Home,
  Image,
  Link2,
  List,
  Mail,
  Settings,
  Search,
  Users,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { demo, snoozeTopics, type Topic, type Column, type Kind, type Profile, type Display } from './model'

export const UiContext = createContext<{ en: boolean; avatars?: Record<string, string> }>({ en: false })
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
}
export function titleOf(c: Column, en: boolean) {
  if (c.title) return c.title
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

export function AccountMenu({
  profiles,
  current,
  narrow,
  expand,
  select,
  edit,
  manage,
}: {
  profiles: Profile[]
  current: Profile
  narrow: boolean
  expand: () => void
  select: (id: string) => void
  edit: (profile: Profile) => void
  manage: () => void
}) {
  const t = useText()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (narrow) setOpen(false)
    else if (open) menu.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus()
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
      className="account-switcher"
      onKeyDown={keydown}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        className="drawer-account"
        ref={trigger}
        aria-label={t('アカウント', 'Accounts')}
        aria-haspopup="menu"
        aria-expanded={open}
        title={current.name}
        onClick={() => {
          if (narrow) expand()
          setOpen(!open)
        }}
      >
        <Badge profile={current} />
        {!narrow && (
          <>
            <span>{current.name}</span>
            <ChevronUp size={15} />
          </>
        )}
      </button>
      {open && (
        <div
          className="account-menu"
          ref={menu}
          role="menu"
          aria-labelledby="deck-account-heading"
          tabIndex={-1}
          onClick={(e) => {
            if ((e.target as Element).closest('button')) close()
          }}
        >
          <small id="deck-account-heading">
            {t('このデッキのメインアカウント', 'Primary account for this deck')}
          </small>
          <div className="account-list">
            {profiles.map((p) => (
              <div className="account-row" key={p.id}>
                <button
                  role="menuitemradio"
                  aria-checked={p.id === current.id}
                  tabIndex={-1}
                  onClick={() => select(p.id)}
                >
                  <Badge profile={p} />
                  <span>
                    {p.name}
                    {p.handle && p.name !== '@' + p.handle && <small>@{p.handle}</small>}
                  </span>
                  {p.id === current.id && <Check size={16} />}
                </button>
                <IconButton
                  role="menuitem"
                  icon={Settings}
                  size={16}
                  label={t(p.name + ' の設定', 'Settings for ' + p.name)}
                  tabIndex={-1}
                  onClick={() => edit(p)}
                />
              </div>
            ))}
          </div>
          <button role="menuitem" tabIndex={-1} onClick={manage}>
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
  const p = items.find((p) => p.id === value) || demo
  const t = useText()
  return (
    <div className="profile-select">
      <Badge profile={p} />
      {items.length > 1 ? (
        <select value={value} aria-label={t('アカウント', 'Account')} onChange={(e) => change(e.target.value)}>
          {items.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      ) : (
        <b>{p.name}</b>
      )}
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  footer,
  className = '',
}: {
  title: React.ReactNode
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
        <IconButton icon={X} label={t('閉じる', 'Close')} onClick={close} />
      </header>
      <div className="modal-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </dialog>
  )
}
export function Switch({
  label,
  checked,
  change,
  detail,
}: {
  label: string
  checked: boolean
  change: (v: boolean) => void
  detail?: string
}) {
  return (
    <label className="line">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => change(e.target.checked)} />
    </label>
  )
}
export function DisplayFields({
  value: v,
  set,
  defaults = false,
}: {
  value: Display
  set: (v: Display) => void
  defaults?: boolean
}) {
  const t = useText()
  return (
    <>
      <label className="line">
        {t('カラム幅（px）', 'Width (px)')}
        <div className="row">
          <button type="button" className={!v.width ? 'chip on' : 'chip'} onClick={() => set({ ...v, width: 0 })}>
            {t('自動', 'Auto')}
          </button>
          <input
            type="number"
            min={300}
            max={1600}
            placeholder="300–1600"
            value={v.width || ''}
            onChange={(e) => set({ ...v, width: +e.target.value })}
          />
        </div>
      </label>
      <Switch
        label={t('X のサイドバー', 'X sidebar')}
        checked={v.sidebar}
        change={(sidebar) => set({ ...v, sidebar })}
      />
      <Switch
        label={t('ホームの投稿ボックス', 'Inline home composer')}
        checked={v.composer}
        change={(composer) => set({ ...v, composer })}
      />
      <Switch
        label={t('X のページヘッダー', 'X page header')}
        checked={v.header}
        change={(header) => set({ ...v, header })}
      />
      <label className="line">
        <span>
          {t('自動更新間隔（秒）', 'Auto refresh interval (seconds)')}
          <small>
            {defaults
              ? t('新しいカラムに適用。5〜86400 秒、0 で無効', 'For new columns. 5–86400 seconds, 0 to disable.')
              : t(
                  '5〜86400 秒、0 で無効。閲覧中・入力中は一時停止',
                  '5–86400 seconds, 0 to disable. Pauses while reading or typing.',
                )}
          </small>
        </span>
        <input
          type="number"
          id="refresh-seconds"
          min={0}
          max={86400}
          value={v.refreshSeconds}
          onChange={(e) => set({ ...v, refreshSeconds: +e.target.value })}
        />
      </label>
    </>
  )
}
export function SnoozeTopics({ value, set }: { value: Topic[]; set: (topics: Topic[]) => void }) {
  const t = useText()
  return (
    <div className="snooze">
      <p className="hint">
        {t(
          'ホームの「おすすめ」で、選んだトピックのスヌーズが切れるたびに再設定します。Xのアカウント全体に反映されます。チェックを外すと次回から再設定しません。',
          'Renew snoozes on the Home For you tab when they expire. This affects your whole X account. Uncheck to stop future renewals.',
        )}
      </p>
      <div className="topics">
        {(Object.keys(snoozeTopics) as Topic[]).map((id) => (
          <label key={id}>
            <input
              type="checkbox"
              checked={value.includes(id)}
              onChange={(e) => set(e.target.checked ? [...value, id] : value.filter((topic) => topic !== id))}
            />
            {t(snoozeTopics[id][0], snoozeTopics[id][1])}
          </label>
        ))}
      </div>
    </div>
  )
}

export function ProfileFields({ value: p, set }: { value: Profile; set: (v: Profile) => void }) {
  const t = useText()
  return (
    <>
      <label className="field">
        {t('表示名', 'Display name')}
        <input maxLength={48} value={p.name} onChange={(e) => set({ ...p, name: e.target.value })} />
      </label>
      <div className="line">
        <Badge profile={p} />
        <label className="row">
          {t('バッジ', 'Badge')}
          <input
            maxLength={3}
            className="short"
            value={p.badge}
            onChange={(e) => set({ ...p, badge: e.target.value })}
          />
        </label>
        <label className="row">
          {t('色', 'Color')}
          <input type="color" value={p.color} onChange={(e) => set({ ...p, color: e.target.value })} />
        </label>
      </div>
      <h3>{t('スヌーズするトピック', 'Snoozed topics')}</h3>
      <SnoozeTopics value={p.snoozedTopics ?? []} set={(snoozedTopics) => set({ ...p, snoozedTopics })} />
    </>
  )
}
export function Help({ close }: { close: () => void }) {
  const t = useText()
  const keys = [
    ['Ctrl + N', t('新規投稿', 'Compose')],
    ['Ctrl + P / Ctrl + Shift + P', t('投稿アカウントを切り替え', 'Cycle posting accounts')],
    ['Ctrl + Enter', t('投稿する', 'Send post')],
    ['Ctrl + K / F3', t('検索欄に移動', 'Focus search box')],
    ['Ctrl + 1–9 / ← →', t('カラムを選択', 'Focus column')],
    ['Ctrl + Shift + ← →', t('カラムを移動', 'Move column')],
    ['Shift + Wheel', t('横スクロール', 'Scroll horizontally')],
    ['Ctrl + ↑ ↓', t('ポストを選択', 'Select post')],
    ['Ctrl + F / Ctrl + L', t('選択したポストにいいね', 'Like selected post')],
    ['Ctrl + R / Ctrl + B', t('リポスト / ブックマーク', 'Repost / bookmark')],
    ['Home / End', t('先頭 / 末尾', 'Top / bottom')],
    ['F5', t('再読み込み', 'Reload')],
    ['F9 / F10', t('サイドバー切り替え / 操作バーを表示', 'Toggle sidebar / Reveal toolbar')],
    ['Ctrl + Q', t('TimelineDeck を終了', 'Quit TimelineDeck')],
    ['Backspace', t('戻る', 'Go back')],
    ['? / Esc', t('ヘルプ / 閉じる', 'Help / close')],
  ]
  return (
    <Modal title={t('キーボードショートカット', 'Keyboard shortcuts')} close={close}>
      {keys.map(([key, label]) => (
        <div className="line" key={key}>
          {label}
          <kbd>{key}</kbd>
        </div>
      ))}
      <p className="hint">
        {t(
          'カラム上端付近でポインターを少し止めるとタイトルバーが現れます。青い線の位置へドラッグして並べ替え、ダブルクリックで再読み込みできます。X の URL や .url ファイルをドロップするとカラムを追加できます。',
          'Hover near the top of a column to show its title bar. Drag it to the blue insertion line or double-click to reload. Drop X links or .url shortcuts to add columns.',
        )}
      </p>
    </Modal>
  )
}
