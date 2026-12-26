import { displayOptions, overridesOf, resolveDisplay } from '@timelinedeck/core/inheritance'
import { validHeight, minimumHeight, maximumHeight, type TileHeight } from '@timelinedeck/core/tiles'
import { useEffect, useState } from 'react'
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
import {
  DisplayFields,
  FilterFields,
  ImageFields,
  IconButton,
  NumberField,
  type LocalSettings,
  Switch,
  kinds,
  Modal,
  Profiles,
  ProfileActions,
  type ProfileDestination,
  ProfileFields,
  RefreshInterval,
  updateLocal,
  useText,
} from './controls'
import {
  queryUrl,
  searchesFor,
  savedSearchLimit,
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
              'いま X の画面で選べるログイン方法です。選ぶと X の画面に切り替わるので、そこで入力してください。',
              'Choose a sign-in method available on X, then enter your details on the X screen.',
            )
          : t(
              '現在の X の画面では他のログイン方法を確認できません。X に戻ってログインを進めるか、X のヘルプをご確認ください。',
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
        {t('ログイン確認（2段階認証）のヘルプ', 'X two-factor authentication help')}
      </button>
    </div>
  )
}

export function AddColumn({
  initialKind,
  state,
  close,
  add,
  targets,
  selected,
  setProfile,
}: {
  initialKind?: 'search'
  state: State
  close: () => void
  add: (c: Column, below?: string) => void
  targets: { id: string; title: string }[]
  selected: Profile
  setProfile: (profile: string) => void
}) {
  const t = useText()
  const [below, setBelow] = useState('')
  const [kind, setKind] = useState<Kind | undefined>(initialKind)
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
            <option value="">{t('右端に新しい列として追加', 'New column on the right')}</option>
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
          {kind === 'search' && searchesFor(state, selected.id).length >= savedSearchLimit && (
            <small role="status">
              {t(
                `保存済み検索は${savedSearchLimit}件までです。タイルを追加しても検索条件は保存されません。`,
                `You have ${savedSearchLimit} saved searches. Adding a tile will not save this search.`,
              )}
            </small>
          )}
          {error && <p className="error">{error}</p>}
        </form>
      )}
      <p className="hint">
        {t(
          'X の URL や Web ページのショートカット（.url）をデッキにドラッグしても追加できます。',
          'Drag an X link or .url web shortcut onto your deck to add it.',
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
  air = false,
  close: leave,
  guard,
  save,
  duplicate,
  remove,
  confirm,
  setConfirm,
  lastDeckTitle,
  pixels,
  share,
  others,
  position: currentPosition,
  count,
}: {
  column: Column
  defaults: Display
  words?: WordRule[]
  allowed?: WordRule[]
  addWord: (list: WordList) => void
  profiles: Profile[]
  current?: string
  air?: boolean
  close: () => void
  // Lets the Escape key ask before unsaved changes are lost.
  guard: React.RefObject<(() => boolean) | undefined>
  save: (c: Partial<Column>, to?: number) => void
  duplicate: (c: Column) => void
  remove: (removeDeck: boolean) => void
  confirm: boolean
  setConfirm: (value: boolean) => void
  lastDeckTitle?: string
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
  const [draft, setDraft] = useState<LocalSettings['values']>()
  const owner = profiles.find((p) => p.id === v.profile)
  const local: LocalSettings = {
    level: 'tile',
    values: draft ?? overridesOf(column),
    save: setDraft,
    account: owner && overridesOf(owner).active,
  }
  const effective = resolveDisplay(tileDefaults(defaults, owner), local.values.active)
  const [openedToRemove] = useState(confirm)
  const [destination, move] = useState<number>()
  const position = Math.min(destination ?? currentPosition, count - 1)
  const moved = position !== currentPosition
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
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const dirty =
    moved ||
    (!!height && !same(height, column.height)) ||
    (!!draft && !same(draft.active, overridesOf(column).active)) ||
    Object.entries(choices).some(([id, on]) => on !== !!column.wordIds?.includes(id)) ||
    (Object.keys({ ...v, ...original }) as (keyof Column)[]).some((key) => !same(v[key], original[key]))
  const [discarding, setDiscarding] = useState(false)
  function close() {
    if (dirty) setDiscarding(true)
    else leave()
  }
  useEffect(() => {
    guard.current = () => {
      if (dirty) setDiscarding(true)
      return dirty
    }
    return () => {
      guard.current = undefined
    }
  })
  const changeUrl = (value: string) => set({ ...v, self: false, url: value })
  return (
    <Modal
      title={t('タイル設定', 'Tile settings')}
      close={close}
      footer={
        discarding ? (
          <>
            <span className="grow" role="alert">
              {t('変更を破棄しますか？', 'Discard changes?')}
            </span>
            <button className="secondary" autoFocus onClick={() => setDiscarding(false)}>
              {t('編集を続ける', 'Keep editing')}
            </button>
            <button className="danger" onClick={leave}>
              {t('破棄', 'Discard')}
            </button>
          </>
        ) : confirm && lastDeckTitle ? (
          <div className="grow">
            <p role="alert" style={{ overflowWrap: 'anywhere', marginBottom: 10 }}>
              {t(
                `「${lastDeckTitle}」の最後のタイルです。デッキごと削除すると、このウィンドウも閉じます。元に戻せません。`,
                `This is the last tile in “${lastDeckTitle}”. Deleting the deck also closes its window. This cannot be undone.`,
              )}
            </p>
            <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button
                className="secondary"
                autoFocus
                onClick={openedToRemove && !dirty ? leave : () => setConfirm(false)}
              >
                {t('キャンセル', 'Cancel')}
              </button>
              <button className="secondary" onClick={() => remove(false)}>
                {t('タイルだけ削除', 'Remove tile only')}
              </button>
              <button className="danger" onClick={() => remove(true)}>
                {t('デッキごと削除', 'Delete deck')}
              </button>
            </div>
          </div>
        ) : confirm ? (
          <>
            <span className="grow">{t('タイルを削除しますか？', 'Remove tile?')}</span>
            <button className="secondary" onClick={() => setConfirm(false)}>
              {t('キャンセル', 'Cancel')}
            </button>
            <button className="danger" onClick={() => remove(false)}>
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
            <button className="secondary" onClick={leave}>
              {t('キャンセル', 'Cancel')}
            </button>
            <button
              className="primary"
              disabled={!valid}
              onClick={() => {
                // Preserve changes made from the title bar while this editor was open.
                const next = result()
                save(
                  {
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
                  },
                  moved ? position : undefined,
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
            onClick={() => move(position - 1)}
          />
          <span>
            {position + 1} / {count}
          </span>
          <IconButton
            icon={ArrowRight}
            disabled={position === count - 1}
            label={t('次へ移動', 'Move later')}
            onClick={() => move(position + 1)}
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
        {web ? t('URL', 'URL') : t('最初に開く URL', 'Starting URL')}
        <input value={v.url} onChange={(e) => changeUrl(e.target.value)} />
      </label>
      {web
        ? url === undefined && (
            <small className="error">{t('Web ページの URL を指定してください', 'Enter a web URL')}</small>
          )
        : !url && <small className="error">{t('X の URL を指定してください', 'Enter an X URL')}</small>}
      {!web && (
        <button className="link" disabled={!current || current === v.url} onClick={() => changeUrl(current!)}>
          {t('今開いているページを最初の URL にする', 'Use current page as starting URL')}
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
              ? t('高さをキープ', 'Fixed height')
              : t('高さをキープしていない部分の割合', 'Share of flexible height')}
          </small>
        </span>
        <div className="row">
          <NumberField
            aria-label={t('タイルの高さ', 'Tile height')}
            value={Math.round(size.value * 100) / 100}
            min={size.unit === 'px' ? minimumHeight : 0.01}
            max={size.unit === 'px' ? maximumHeight : others ? 99.99 : 100}
            step={size.unit === 'px' ? 1 : 0.01}
            disabled={!others && size.unit === '%'}
            change={(value) => setHeight({ ...size, value })}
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
      <DisplayFields
        local={local}
        value={settings}
        kind={web || !url ? v.kind : kindOf(url)}
        set={(d) => {
          if (d.showReposts !== v.showReposts) return set({ ...v, showReposts: d.showReposts })
          updateLocal(local, { display: displayOptions(d) })
        }}
      />
      <RefreshInterval
        local={local}
        value={settings.refreshSeconds}
        notifications={notifications}
        web={web}
        change={(refreshSeconds) => updateLocal(local, { refreshSeconds })}
      />
      {web && window.deck.capabilities.web && (
        <>
          <Switch
            label={t('別ウィンドウで開くリンクをこのタイル内に表示', 'Open new-window links in this tile')}
            checked={v.blockNewWindows ?? true}
            change={(blockNewWindows) => set({ ...v, blockNewWindows })}
            detail={t(
              'オンでは新しい窓で開くリンクをこのタイル内に表示します。オフでは「リンクを開く場所」の設定で開きます。Shift を押しながら開くと、通常は外部ブラウザ、Webタイル設定時は隣に新しいWebタイルで開きます。',
              'When on, links that request a new window open inside this tile. When off, they follow “Open links in”. Hold Shift to open externally, or in a new adjacent Web tile when Web tiles are preferred.',
            )}
          />
          {window.deck.capabilities.extensions && <WebTileAddons profile={v.profile} air={air} />}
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
  done: (profile: Profile, next?: ProfileDestination) => Promise<void>
  close: () => void
}) {
  const [p, setP] = useState(profile)
  const valid = !!p.name.trim() && isHandle(p.handle)
  const t = useText()
  return (
    <Modal
      title={t('アカウントの設定', 'Account setup')}
      className="account-setup"
      close={close}
      footer={<ProfileActions setup valid={valid} save={(next) => done(p, next)} />}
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
