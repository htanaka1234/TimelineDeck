import { displayOptions, overridesOf, resolveDisplay, type Overrides } from '@timelinedeck/core/inheritance'
import { validHeight, minimumHeight, maximumHeight, type TileHeight } from '@timelinedeck/core/tiles'
import { useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CopyPlus,
  ImagePlus,
  KeyRound,
  Layers,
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
import {
  DisplayFields,
  OverrideSwitch,
  FilterFields,
  ImageFields,
  IconButton,
  Switch,
  kinds,
  Modal,
  Profiles,
  ProfileFields,
  useText,
} from './controls'
import {
  queryUrl,
  xUrl,
  isHandle,
  kindOf,
  validDisplay,
  tileDefaults,
  makeColumn,
  makeWebTile,
  webAddress,
  columnUrl,
  type Profile,
  type Column,
  type Display,
  type Kind,
  type State,
  type Topic,
} from '@timelinedeck/core/model'
import { Avatar, type Post } from './demo'
import type { WordList, WordRule } from '@timelinedeck/core/words'
import { WordLabel } from './word-settings'
import { WebTileAddons } from './web-addons'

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
        onClick={(event) =>
          window.deck.link(
            'https://help.x.com/' + t('ja', 'en') + '/managing-your-account/issues-with-login-authentication',
            undefined,
            event.shiftKey,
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
  targets,
  selected,
  setProfile,
}: {
  state: State
  close: () => void
  add: (c: Column, below?: string) => void
  targets: { id: string; title: string }[]
  selected: Profile
  setProfile: (profile: string) => void
}) {
  const t = useText()
  const [below, setBelow] = useState('')
  const [kind, setKind] = useState<Kind>()
  const [input, setInput] = useState('')
  const [latest, setLatest] = useState(true)
  const [error, setError] = useState('')
  function choose(k: Kind) {
    if (k === 'web')
      return add(makeWebTile(state.prefs.defaults.width, '', '', state.prefs.defaults.refreshSeconds), below)
    setKind(k)
    setInput('')
    setError('')
    if (!['url', 'search', 'profile', 'lists'].includes(k))
      add(makeColumn(selected, k, state.prefs.defaults), below)
  }
  function submit() {
    if (!kind || kind === 'web') return
    const v = input.trim()
    let value = xUrl(v)
    if (!value && kind === 'profile' && /^@?[a-z0-9_]{1,15}$/i.test(v))
      value = 'https://x.com/' + v.replace(/^@/, '')
    if (!value && kind === 'lists' && /^\d+$/.test(v)) value = 'https://x.com/i/lists/' + v
    if (kind === 'search' && v) value = queryUrl(v, latest)
    if (!value && (v || !['profile', 'lists'].includes(kind)))
      return setError(t('入力内容を確認してください', 'Check the input'))
    add(makeColumn(selected, kind, state.prefs.defaults, value), below)
  }
  return (
    <Modal title={t('タイルを追加', 'Add tile')} close={close} className="add-modal">
      <div className="line">
        <span>{t('アカウント', 'Account')}</span>
        <Profiles items={state.profiles} value={selected.id} change={setProfile} />
      </div>
      {targets.length > 0 && (
        <label className="line">
          {t('追加位置', 'Placement')}
          <select value={below} onChange={(e) => setBelow(e.target.value)}>
            <option value="">{t('右端の新規カラム', 'New column on the right')}</option>
            {targets.map((target, i) => (
              <option key={target.id} value={target.id}>
                {t(`${i + 1}. ${target.title} の下`, `Below ${i + 1}. ${target.title}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="choice-grid">
        {(Object.keys(kinds) as Kind[]).map((k) => {
          if (k === 'web' && !window.deck.capabilities.web) return null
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
  defaults,
  words = [],
  allowed = [],
  addWord,
  profiles,
  current,
  close,
  save,
  duplicate,
  remove,
  shift,
  pixels,
  share,
  others,
  position,
  count,
}: {
  column: Column
  defaults: Display
  words?: WordRule[]
  allowed?: WordRule[]
  addWord: (list: WordList) => void
  profiles: Profile[]
  current?: string
  close: () => void
  save: (c: Partial<Column>) => void
  duplicate: (c: Column) => void
  remove: () => void
  shift: (i: number) => void
  pixels?: number
  share?: number
  others: number
  position: number
  count: number
}) {
  const t = useText()
  const [original] = useState(column)
  const [height, setHeight] = useState<TileHeight>()
  const size = height ?? column.height ?? { unit: '%', value: 100 }
  const validSize =
    !height ||
    (validHeight(height) && (height.unit === 'px' || (others ? height.value < 100 : height.value === 100)))
  const [v, set] = useState(column)
  // Combine explicit edits with any rules applied or removed in Settings
  // while this window was open.
  const [choices, choose] = useState<Record<string, boolean>>({})
  const checked = (id: string) => choices[id] ?? !!column.wordIds?.includes(id)
  const wordIds = [...words, ...allowed].filter((w) => checked(w.id)).map((w) => w.id)
  const [draft, setDraft] = useState<Overrides>()
  const local = {
    values: draft ?? overridesOf(column),
    save: (next: Overrides) => {
      if (!validDisplay({ ...defaults, width: next.paused.display?.width ?? 0 }))
        next.paused.display = displayOptions(tileDefaults(defaults, owner))
      if (!validDisplay({ ...defaults, refreshSeconds: next.paused.refreshSeconds ?? 0 }))
        next.paused.refreshSeconds = tileDefaults(defaults, owner).refreshSeconds
      setDraft(next)
    },
  }
  const owner = profiles.find((p) => p.id === v.profile)
  const effective = resolveDisplay(tileDefaults(defaults, owner), local.values.active)
  const [confirm, setConfirm] = useState(false)
  const web = column.kind === 'web'
  const url = web ? v.url.trim() && webAddress(v.url) : xUrl(v.url)
  const notifications = !web && !!url && kindOf(url) === 'notifications'
  const settings = {
    ...v,
    width: effective.width,
    sidebar: effective.sidebar,
    composer: effective.composer,
    header: effective.header,
    refreshSeconds: notifications ? column.refreshSeconds : effective.refreshSeconds,
    overrides: local.values,
    images: undefined,
    filter: undefined,
  }
  const valid =
    validSize &&
    validDisplay(settings) &&
    (web ? url !== undefined : !!url && (!profiles.length || profiles.some((p) => p.id === v.profile)))
  const result = () => ({
    ...settings,
    url: url ?? '',
    kind: web || v.self ? v.kind : kindOf(url!),
    homeTab: !web && url && kindOf(url) === 'home' ? v.homeTab : undefined,
    wordIds: !web && wordIds.length ? wordIds : undefined,
  })
  const changeUrl = (value: string) => set({ ...v, self: false, url: value })
  return (
    <Modal
      title={t('タイル設定', 'Tile settings')}
      headingAction={
        <OverrideSwitch
          local={local}
          display={effective}
          kind={web || !url ? v.kind : kindOf(url)}
          notifications={notifications}
        />
      }
      close={close}
      footer={
        confirm ? (
          <>
            <span className="grow">{t('タイルを削除しますか？', 'Remove tile?')}</span>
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
              label={t('タイルを削除', 'Remove tile')}
              onClick={() => setConfirm(true)}
            />
            <button className="secondary" disabled={!valid} onClick={() => duplicate(result())}>
              <CopyPlus size={16} />
              {t('タイルを複製', 'Duplicate tile')}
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
                save({
                  ...(height ? { height } : {}),
                  ...Object.fromEntries(
                    Object.entries(next).filter(([field, value]) => {
                      switch (field) {
                        case 'height':
                        case 'stack':
                          return false
                        case 'overrides':
                          return !!draft
                        case 'images':
                        case 'filter':
                          return !!draft && column[field] !== undefined
                        case 'wordIds':
                          return JSON.stringify(value) !== JSON.stringify(column[field])
                        case 'width':
                        case 'sidebar':
                        case 'composer':
                        case 'header':
                        case 'refreshSeconds':
                          return false
                        default:
                          return value !== original[field as keyof Column]
                      }
                    }),
                  ),
                })
              }}
            >
              {t('適用', 'Apply')}
            </button>
          </>
        )
      }
    >
      <div className="line">
        {!web && (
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
        )}
        <div className="row">
          <IconButton
            icon={ArrowLeft}
            disabled={!position}
            label={t('前へ移動', 'Move earlier')}
            onClick={() => shift(-1)}
          />
          <span>
            {position + 1} / {count}
          </span>
          <IconButton
            icon={ArrowRight}
            disabled={position === count - 1}
            label={t('次へ移動', 'Move later')}
            onClick={() => shift(1)}
          />
        </div>
      </div>
      <label className="field">
        {t('タイル名', 'Tile name')}
        <input
          value={v.title}
          placeholder={t('自動', 'Automatic')}
          maxLength={72}
          onChange={(e) => set({ ...v, title: e.target.value })}
        />
      </label>
      <label className="field">
        {web ? t('URL', 'URL') : t('ベース URL', 'Base URL')}
        <input value={v.url} onChange={(e) => changeUrl(e.target.value)} />
      </label>
      {web
        ? url === undefined && (
            <small className="error">{t('Web の URL を指定してください', 'Enter a web URL')}</small>
          )
        : !url && <small className="error">{t('X の URL を指定してください', 'Enter an X URL')}</small>}
      {!web && (
        <button className="link" disabled={!current || current === v.url} onClick={() => changeUrl(current!)}>
          {t('現在のページをベース URL にする', 'Use current page as base URL')}
        </button>
      )}
      {!web && url && kindOf(url) === 'home' && (
        <label className="line">
          {t('ホームのタイムライン', 'Home timeline')}
          <select
            value={v.homeTab ?? 'forYou'}
            onChange={(e) => set({ ...v, homeTab: e.target.value === 'following' ? 'following' : 'forYou' })}
          >
            <option value="forYou">{t('おすすめ', 'For you')}</option>
            <option value="following">{t('フォロー中', 'Following')}</option>
          </select>
        </label>
      )}
      <div className="line">
        <span>
          {t('タイルの高さ', 'Tile height')}
          <small>
            {size.unit === 'px'
              ? t('固定', 'Locked')
              : t('固定分を除いた高さの割合', 'Share of the unlocked space')}
          </small>
        </span>
        <div className="row">
          <input
            type="number"
            aria-label={t('タイルの高さ', 'Tile height')}
            value={height ? height.value || '' : Math.round(size.value * 100) / 100}
            min={size.unit === 'px' ? minimumHeight : 0.01}
            max={size.unit === 'px' ? maximumHeight : others ? 99.99 : 100}
            step={size.unit === 'px' ? 1 : 0.01}
            disabled={!others && size.unit === '%'}
            onChange={(e) => setHeight({ ...size, value: +e.target.value })}
          />
          <select
            aria-label={t('高さの単位', 'Height unit')}
            value={size.unit}
            onChange={(e) =>
              setHeight(
                e.target.value === 'px'
                  ? {
                      unit: 'px',
                      value: column.height?.unit === 'px' ? column.height.value : pixels || minimumHeight,
                    }
                  : { unit: '%', value: others ? Math.min(99.99, share ?? 50) : 100 },
              )
            }
          >
            <option value="%">%</option>
            <option value="px">px</option>
          </select>
        </div>
      </div>
      {!validSize && (
        <small className="error">
          {size.unit === 'px'
            ? t(
                `${minimumHeight}〜${maximumHeight} px の整数で指定してください。`,
                `Enter a whole number from ${minimumHeight} to ${maximumHeight} px.`,
              )
            : t(
                '0 より大きく 100 未満の割合を指定してください。',
                'Enter a percentage greater than 0 and less than 100.',
              )}
        </small>
      )}
      <DisplayFields
        local={local}
        value={settings}
        kind={web || !url ? v.kind : kindOf(url)}
        notifications={notifications}
        set={(d) => {
          if (d.showReposts !== v.showReposts) return set({ ...v, showReposts: d.showReposts })
          const patch =
            d.refreshSeconds !== settings.refreshSeconds
              ? { refreshSeconds: d.refreshSeconds }
              : { display: displayOptions(d) }
          setDraft({ ...local.values, active: { ...local.values.active, ...patch } })
        }}
      />
      {web && window.deck.capabilities.web && (
        <>
          <Switch
            label={t('新規ウィンドウをブロック', 'Block new windows')}
            checked={v.blockNewWindows ?? true}
            change={(blockNewWindows) => set({ ...v, blockNewWindows })}
            detail={t(
              'オンでこのタイル内、オフで優先するブラウザに開きます。Shift を押しながら開くと外部ブラウザを使います。',
              'Open in this tile when on, or in the preferred browser when off. Hold Shift to open externally.',
            )}
          />
          {window.deck.capabilities.extensions && <WebTileAddons profile={v.profile} />}
        </>
      )}
      {!web && (
        <>
          <ImageFields level="column" local={local} value={effective.images} />
          {[words, allowed].map((list, index) => (
            <section className="column-words" key={index}>
              <div className="row">
                <h3 className="grow">
                  {index ? t('許可ワード', 'Allowed words') : t('禁止ワード', 'Blocked words')}
                </h3>
                <button
                  type="button"
                  className="chip"
                  onClick={() => addWord(index ? 'allowedWords' : 'blockedWords')}
                >
                  <Plus size={15} />
                  {index ? t('許可ワードを追加', 'Add allowed word') : t('禁止ワードを追加', 'Add blocked word')}
                </button>
              </div>
              {list.map((word) => (
                <label className="row" key={word.id}>
                  <input
                    type="checkbox"
                    checked={checked(word.id)}
                    onChange={(e) => choose({ ...choices, [word.id]: e.target.checked })}
                  />
                  <WordLabel word={word} />
                </label>
              ))}
            </section>
          ))}
          <FilterFields level="column" local={local} value={effective.filter} />
        </>
      )}
    </Modal>
  )
}
export function Setup({
  profile,
  defaults,
  topics,
  done,
  close,
}: {
  profile: Profile
  defaults: Display
  topics: Topic[]
  done: (profile: Profile, next: 'finish' | 'column' | 'deck') => Promise<void>
  close: () => void
}) {
  const [p, setP] = useState(profile)
  const [saving, setSaving] = useState(false)
  const valid = !saving && !!p.name.trim() && isHandle(p.handle)
  async function finish(next: 'finish' | 'column' | 'deck') {
    if (!valid) return
    setSaving(true)
    try {
      await done(p, next)
    } finally {
      setSaving(false)
    }
  }
  const t = useText()
  return (
    <Modal
      title={t('アカウントの設定', 'Account setup')}
      className="account-setup"
      close={close}
      footer={
        <>
          <button className="secondary" disabled={!valid} onClick={() => finish('deck')}>
            <Layers size={16} />
            {t('設定を完了してデッキを作成', 'Finish and create a deck')}
          </button>
          <button className="secondary" disabled={!valid} onClick={() => finish('column')}>
            <Plus size={16} />
            {t('設定を完了してタイルを追加', 'Finish and add a tile')}
          </button>
          <button className="primary" disabled={!valid} onClick={() => finish('finish')}>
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
      <ProfileFields value={p} set={setP} setup={{ defaults, topics }} />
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
