import React, { createContext, useContext, useEffect, useRef } from 'react'
import {
  AtSign,
  Bell,
  Bookmark,
  CalendarClock,
  Compass,
  Heart,
  Home,
  Image,
  Link2,
  List,
  Mail,
  Search,
  Users,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import { demo, type Column, type Kind, type Profile, type Display } from './model'

export const English = createContext(false)
export const useText = () => {
  const en = useContext(English)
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
  return p.id === demo.id ? (
    <img className="badge" alt="Haruto" src="assets/user.jpg" />
  ) : (
    <span className="badge" style={{ background: p.color }} title={p.name}>
      {p.badge || p.name.slice(0, 1)}
    </span>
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
  const dialog = useRef<HTMLDialogElement>(null)
  const t = useText()
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      aria-label={typeof title === 'string' ? title : undefined}
      className={className}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onMouseDown={(e) => {
        if (e.target === dialog.current && !className.includes('native')) {
          const b = dialog.current.getBoundingClientRect()
          if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) close()
        }
      }}
    >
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
  visibility = false,
}: {
  label: string
  checked: boolean
  change: (v: boolean) => void
  detail?: string
  visibility?: boolean
}) {
  const t = useText()
  return (
    <label className="line">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      {visibility && (
        <small className="visibility-state" aria-hidden="true">
          {checked ? t('表示', 'Shown') : t('非表示', 'Hidden')}
        </small>
      )}
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => change(e.target.checked)} />
    </label>
  )
}
export function DisplayFields({ value: v, set }: { value: Display; set: (v: Display) => void }) {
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
        visibility
        label={t('X のサイドバー', 'X sidebar')}
        checked={v.sidebar}
        change={(sidebar) => set({ ...v, sidebar })}
      />
      <Switch
        visibility
        label={t('ホームの投稿ボックス', 'Inline home composer')}
        checked={v.composer}
        change={(composer) => set({ ...v, composer })}
      />
      <Switch
        visibility
        label={t('X のページヘッダー', 'X page header')}
        checked={v.header}
        change={(header) => set({ ...v, header })}
      />
      <label className="line">
        <span>
          {t('定期再読み込み（分）', 'Hard reload (minutes)')}
          <small>{t('0 で無効。閲覧中・入力中は一時停止', '0 disables it. Paused when reading or typing.')}</small>
        </span>
        <input
          type="number"
          min={0}
          max={1440}
          value={v.minutes}
          onChange={(e) => set({ ...v, minutes: +e.target.value })}
        />
      </label>
    </>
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
