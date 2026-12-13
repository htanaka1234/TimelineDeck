import { useState } from 'react'
import type { Change } from './workspace'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  ImagePlus,
  KeyRound,
  Mail,
  MessageSquareText,
  Plus,
  ShieldCheck,
  Smartphone,
  Ticket,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import { DisplayFields, IconButton, kinds, Modal, Profiles, ProfileFields, useText } from './controls'
import {
  queryUrl,
  xUrl,
  isHandle,
  kindOf,
  validDisplay,
  id,
  makeColumn,
  columnUrl,
  type Profile,
  type Column,
  type Kind,
  type State,
} from './model'
import { Avatar, type Post } from './demo'

const authOptions = [
  ['app', ShieldCheck, '認証アプリ', 'Authenticator app'],
  ['sms', MessageSquareText, 'ショートメール（SMS）', 'Text message (SMS)'],
  ['backup', Ticket, 'バックアップコード', 'Backup code'],
  ['password', KeyRound, 'パスワード', 'Password'],
  ['email', Mail, 'メールアドレスまたはユーザー名', 'Email or username'],
  ['phone', Smartphone, '電話番号', 'Phone number'],
  ['google', UserRound, 'Google で続ける', 'Continue with Google'],
  ['apple', UserRound, 'Apple で続ける', 'Continue with Apple'],
  ['other', ChevronDown, 'X で他の認証方法を表示', 'Show more options on X'],
] as const

export function AuthMethods({ methods, choose }: { methods: string[]; choose: (method: string) => void }) {
  const t = useText()
  const available = authOptions.filter(([id]) => methods.includes(id))
  return (
    <div className="auth-methods">
      <p>
        {available.length
          ? t(
              'X が現在提示している方法です。入力は X の画面で行います。',
              'These methods are available on X. Enter your details on X.',
            )
          : t(
              '現在の X の画面では他の認証方法を確認できません。X に戻ってログインを進めるか、X のヘルプをご確認ください。',
              'No other methods were found on this screen. Continue on X or visit X Help.',
            )}
      </p>
      {available.map(([id, Icon, ja, en]) => (
        <button key={id} data-auth={id} onClick={() => choose(id)}>
          <Icon size={19} />
          <span>{t(ja, en)}</span>
          <ChevronRight size={16} />
        </button>
      ))}
      <button
        className="link"
        onClick={() =>
          window.deck.link(
            'https://help.x.com/' + t('ja', 'en') + '/managing-your-account/issues-with-login-authentication',
          )
        }
      >
        {t('X の2要素認証のヘルプ', 'X two-factor authentication help')}
      </button>
    </div>
  )
}

export function AddColumn({
  state,
  close,
  add,
  selected,
  setProfile,
}: {
  state: State
  close: () => void
  add: (c: Column) => void
  selected: Profile
  setProfile: (profile: string) => void
}) {
  const t = useText()
  const [kind, setKind] = useState<Kind>()
  const [input, setInput] = useState('')
  const [latest, setLatest] = useState(true)
  const [error, setError] = useState('')
  function choose(k: Kind) {
    setKind(k)
    setInput('')
    setError('')
    if (!['url', 'search', 'profile', 'lists'].includes(k)) add(makeColumn(selected, k, state.prefs.defaults))
  }
  function submit() {
    if (!kind) return
    const v = input.trim()
    let value = xUrl(v)
    if (!value && kind === 'profile' && /^@?[a-z0-9_]{1,15}$/i.test(v))
      value = 'https://x.com/' + v.replace(/^@/, '')
    if (!value && kind === 'lists' && /^\d+$/.test(v)) value = 'https://x.com/i/lists/' + v
    if (kind === 'search' && v) value = queryUrl(v, latest)
    if (!value && (v || !['profile', 'lists'].includes(kind)))
      return setError(t('入力内容を確認してください', 'Check the input'))
    add(makeColumn(selected, kind, state.prefs.defaults, value))
  }
  return (
    <Modal title={t('カラムを追加', 'Add column')} close={close} className="add-modal">
      <div className="line">
        <span>{t('アカウント', 'Account')}</span>
        <Profiles items={state.profiles} value={selected.id} change={setProfile} />
      </div>
      <div className="choice-grid">
        {(Object.keys(kinds) as Kind[]).map((k) => {
          const [Icon, ja, en] = kinds[k]
          return (
            <button className={k === kind ? 'on' : ''} key={k} onClick={() => choose(k)}>
              <Icon size={21} />
              {t(ja, en)}
            </button>
          )
        })}
      </div>
      {kind && ['url', 'search', 'profile', 'lists'].includes(kind) && (
        <form
          className="entry"
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <div className="row">
            <input
              key={kind}
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                kind === 'search'
                  ? t('キーワードやハッシュタグ', 'Keywords or hashtags')
                  : kind === 'profile'
                    ? '@username'
                    : kind === 'lists'
                      ? t('リスト ID または URL', 'List ID or URL')
                      : 'https://x.com/…'
              }
            />
            <button className="primary">
              {(kind === 'profile' || kind === 'lists') && !input.trim()
                ? t('自分の一覧を追加', 'Add mine')
                : t('追加', 'Add')}
            </button>
          </div>
          {kind === 'search' && (
            <label className="row">
              <input type="checkbox" checked={latest} onChange={(e) => setLatest(e.target.checked)} />
              {t('最新順で表示', 'Latest first')}
            </label>
          )}
          {error && <p className="error">{error}</p>}
        </form>
      )}
      <p className="hint">
        {t(
          'X の URL や .url ファイルをデッキにドロップしても追加できます。',
          'Drop an X link or .url shortcut onto your deck to add it.',
        )}
      </p>
    </Modal>
  )
}
export function EditColumn({
  column,
  profiles,
  current,
  close,
  save,
  duplicate,
  remove,
  shift,
  position,
  count,
}: {
  column: Column
  profiles: Profile[]
  current?: string
  close: () => void
  save: (c: Partial<Column>) => void
  duplicate: (c: Column) => void
  remove: () => void
  shift: (i: number) => void
  position: number
  count: number
}) {
  const t = useText()
  const [original] = useState(column)
  const [v, set] = useState(column)
  const [confirm, setConfirm] = useState(false)
  const url = xUrl(v.url)
  const valid = !!url && validDisplay(v) && (!profiles.length || profiles.some((p) => p.id === v.profile))
  const result = () => ({ ...v, url, kind: v.self ? v.kind : kindOf(url) })
  const changeUrl = (value: string) => set({ ...v, self: false, url: value })
  return (
    <Modal
      title={t('カラム設定', 'Column settings')}
      close={close}
      footer={
        confirm ? (
          <>
            <span className="grow">{t('カラムを削除しますか？', 'Remove column?')}</span>
            <button className="secondary" onClick={() => setConfirm(false)}>
              {t('キャンセル', 'Cancel')}
            </button>
            <button className="danger" onClick={remove}>
              {t('削除', 'Remove')}
            </button>
          </>
        ) : (
          <>
            <IconButton
              icon={Trash2}
              className="danger-text"
              label={t('カラムを削除', 'Remove column')}
              onClick={() => setConfirm(true)}
            />
            <button className="secondary" disabled={!valid} onClick={() => duplicate(result())}>
              <CopyPlus size={16} />
              {t('カラムを複製', 'Duplicate column')}
            </button>
            <div className="grow" />
            <button className="secondary" onClick={close}>
              {t('キャンセル', 'Cancel')}
            </button>
            <button
              className="primary"
              disabled={!valid}
              onClick={() => {
                // Preserve changes made from the title bar while this editor was open.
                const next = result()
                save(
                  Object.fromEntries(
                    Object.entries(next).filter(([field, value]) => value !== original[field as keyof Column]),
                  ),
                )
              }}
            >
              {t('適用', 'Apply')}
            </button>
          </>
        )
      }
    >
      <div className="line">
        <Profiles
          items={profiles}
          value={v.profile}
          change={(profile) =>
            set({
              ...v,
              profile,
              url: columnUrl(
                v,
                profiles.find((p) => p.id === profile)!,
              ),
            })
          }
        />
        <div className="row">
          <IconButton
            icon={ArrowLeft}
            disabled={!position}
            label={t('左へ移動', 'Move left')}
            onClick={() => shift(-1)}
          />
          <span>
            {position + 1} / {count}
          </span>
          <IconButton
            icon={ArrowRight}
            disabled={position === count - 1}
            label={t('右へ移動', 'Move right')}
            onClick={() => shift(1)}
          />
        </div>
      </div>
      <label className="field">
        {t('カラム名', 'Column name')}
        <input
          value={v.title}
          placeholder={t('自動', 'Automatic')}
          maxLength={72}
          onChange={(e) => set({ ...v, title: e.target.value })}
        />
      </label>
      <label className="field">
        {t('ベース URL', 'Base URL')}
        <input value={v.url} onChange={(e) => changeUrl(e.target.value)} />
      </label>
      {!url && <small className="error">{t('X の URL を指定してください', 'Enter an X URL')}</small>}
      <button className="link" disabled={!current || current === v.url} onClick={() => changeUrl(current!)}>
        {t('現在のページをベース URL にする', 'Use current page as base URL')}
      </button>
      <DisplayFields value={v} set={(d) => set({ ...v, ...d })} />
    </Modal>
  )
}
export function Setup({
  profile,
  done,
  close,
}: {
  profile: Profile
  done: (profile: Profile, openColumns: boolean) => void
  close: () => void
}) {
  const [p, setP] = useState(profile)
  const valid = !!p.name.trim() && isHandle(p.handle)
  const t = useText()
  return (
    <Modal
      title={t('アカウントの設定', 'Account setup')}
      close={close}
      footer={
        <>
          <button className="secondary" disabled={!valid} onClick={() => done(p, true)}>
            <Plus size={16} />
            {t('設定を完了してカラムを追加', 'Finish and add a column')}
          </button>
          <button className="primary" disabled={!valid} onClick={() => done(p, false)}>
            <Check size={16} />
            {t('設定を完了', 'Finish setup')}
          </button>
        </>
      }
    >
      {profile.handle ? (
        <div className="row success">
          <Check size={18} />@{profile.handle} {t('でログインしました', 'signed in')}
        </div>
      ) : (
        <label className="field">
          {t('ユーザー名を確認できなかったため、入力してください', 'Enter your X username to continue')}
          <input
            placeholder="@username"
            value={p.handle}
            onChange={(e) => {
              const handle = e.target.value.replace(/^@/, '')
              setP({ ...p, handle, name: '@' + handle, badge: handle.slice(0, 1).toUpperCase() })
            }}
          />
        </label>
      )}
      <ProfileFields value={p} set={setP} />
    </Modal>
  )
}
export function Decks({
  state,
  close,
  change,
  navigate,
  open,
}: {
  state: State
  close: () => void
  change: (action: Change) => Promise<boolean>
  navigate: (deck: string, separate?: boolean) => void
  open: string[]
}) {
  const [title, setTitle] = useState('')
  const [edit, setEdit] = useState<string>()
  const [confirm, setConfirm] = useState('')
  const t = useText()
  return (
    <Modal title={t('デッキの管理', 'Manage decks')} close={close}>
      {state.decks.map((d) => (
        <div className="line" key={d.id}>
          <button
            className={'switch-deck ' + (state.active === d.id ? 'on' : '')}
            onClick={() => navigate(d.id)}
            title={d.title || undefined}
          >
            <span>{d.title || t('メインデッキ', 'Main deck')}</span>
            <small>{d.columns.length}</small>
          </button>
          {d.id !== state.active && confirm !== d.id && (
            <button className="link" onClick={() => navigate(d.id, true)}>
              {open.includes(d.id)
                ? t('前面に表示', 'Bring to front')
                : t('別ウィンドウで開く', 'Open in new window')}
            </button>
          )}
          <button
            className="link"
            onClick={() => {
              setEdit(d.id)
              setTitle(d.title)
            }}
          >
            {t('名前を変更', 'Rename')}
          </button>
          {state.decks.length > 1 &&
            (confirm === d.id ? (
              <button
                className="danger"
                onClick={() => {
                  void change({ type: 'remove-deck', id: d.id }).then((ok) => {
                    if (ok) close()
                  })
                }}
              >
                {t('カラムごと削除', 'Remove with columns')}
              </button>
            ) : (
              <IconButton label={t('削除', 'Delete')} icon={Trash2} onClick={() => setConfirm(d.id)} />
            ))}
        </div>
      ))}
      <form
        className="row entry"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          const key = edit || id()
          void change({ type: edit ? 'rename-deck' : 'create-deck', id: key, title: title.trim() }).then((ok) => {
            if (!ok) return
            if (edit) close()
            else navigate(key)
          })
        }}
      >
        <input
          maxLength={40}
          placeholder={t('デッキ名', 'Deck name')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="primary" disabled={!title.trim()}>
          {edit ? (
            t('保存', 'Save')
          ) : (
            <>
              <Plus size={16} />
              {t('作成', 'Create')}
            </>
          )}
        </button>
        {edit && (
          <IconButton
            icon={X}
            label={t('キャンセル', 'Cancel')}
            onClick={() => {
              setEdit(undefined)
              setTitle('')
            }}
          />
        )}
      </form>
    </Modal>
  )
}
export function DemoCompose({
  reply,
  send,
  close,
}: {
  reply?: Post
  send: (body: string, image?: string) => void
  close: () => void
}) {
  const [body, setBody] = useState(reply ? '@' + reply.handle + ' ' : '')
  const [image, setImage] = useState<string>()
  const t = useText()
  const valid = !!(body.trim() || image) && body.length <= 280
  return (
    <Modal
      title={reply ? t('返信', 'Reply') : t('新規ポスト', 'New post')}
      close={close}
      footer={
        <>
          <label className="icon file" title={t('画像', 'Image')}>
            <ImagePlus size={21} />
            <input
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file && file.type.startsWith('image/')) setImage(URL.createObjectURL(file))
              }}
            />
          </label>
          <small className="grow">
            {t('デモのため X には送信されません', 'Demo only. Nothing is sent to X.')}
          </small>
          <small>{280 - body.length}</small>
          <button className="primary" disabled={!valid} onClick={() => send(body, image)}>
            {t('ポストする', 'Post')}
          </button>
        </>
      }
    >
      {reply && <p className="hint">{reply.body}</p>}
      <div className="row start">
        <Avatar name="user" />
        <textarea
          autoFocus
          rows={5}
          placeholder={t('いまどうしてる？', 'What’s happening?')}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.ctrlKey && e.key === 'Enter' && valid) send(body, image)
          }}
        />
      </div>
      {image && (
        <div className="attached">
          <img src={image} alt="" />
          <IconButton icon={X} label={t('外す', 'Remove')} onClick={() => setImage(undefined)} />
        </div>
      )}
    </Modal>
  )
}
