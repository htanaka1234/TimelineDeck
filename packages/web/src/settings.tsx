import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { settingsPages as pages, type SettingsPage } from '@timelinedeck/core/panels'
import { SettingsSearch, revealSetting, type SearchTarget } from './settings-search'
import { WordSettings, type WordDrafts } from './word-settings'
import { ShortcutSettings } from './shortcut-settings'
import { displayOptions, overridesOf, type Values } from '@timelinedeck/core/inheritance'
import { accountTileOverrides, type Change } from '@timelinedeck/core/workspace'
import {
  UserRound,
  ArrowLeft,
  Filter,
  Link2,
  RefreshCw,
  Settings2,
  Keyboard,
  PanelsTopLeft,
  Columns2,
  Layers,
  ArrowUp,
  ArrowDown,
  AppWindow,
  BringToFront,
  X,
  Puzzle,
  Database,
  Info as InfoIcon,
  Plus,
  Trash2,
  FolderOpen,
  Pencil,
} from 'lucide-react'
import {
  AccountOption,
  Badge,
  BrowserSelect,
  DisplayFields,
  NumberField,
  FilterFields,
  ImageFields,
  IconButton,
  Modal,
  ProfileActions,
  type ProfileDestination,
  ProfileFields,
  Profiles,
  RefreshInterval,
  SnoozeTopics,
  Switch,
  updateLocal,
  type LocalSettings,
  useText,
} from './controls'
import {
  initialPrefs,
  siteFonts,
  tileDefaults,
  savedSearchLimit,
  searchesFor,
  queryUrl,
  id,
  demo,
  type State,
  type Info,
  type Profile,
  type Preferences,
  chromeStoreId,
  type Language,
  type Theme,
} from '@timelinedeck/core/model'
import { WebAddonControls, addonErrorMessage, useAddons } from './web-addons'
import type { DownloadAction, DownloadSettings } from '@timelinedeck/core/deck'

function Downloads() {
  const t = useText()
  const heading = useRef<HTMLHeadingElement>(null)
  const [settings, setSettings] = useState<DownloadSettings>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function update(action: DownloadAction) {
    setBusy(true)
    if (settings && (action === 'ask' || action === 'direct')) setSettings({ ...settings, ask: action === 'ask' })
    try {
      setSettings(await window.deck.capabilities.downloads!.downloads(action))
      setFailed(false)
    } catch {
      setSettings(settings)
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void update('get')
  }, [])
  useLayoutEffect(() => {
    if (settings && document.activeElement === heading.current)
      heading.current?.parentElement?.querySelector('button')?.focus()
  }, [settings])
  return (
    <section>
      <h3 ref={heading}>{t('ダウンロード', 'Downloads')}</h3>
      <p className="hint">
        {window.deck.capabilities.extensions
          ? t(
              'Webタイルや拡張機能から保存するファイルの保存先です（X の投稿から保存する画像・動画は、保存のたびに場所を選びます）。',
              'Save location for files downloaded from Web tiles and extensions (photos and videos saved from X posts still prompt each time).',
            )
          : t(
              'Webタイルから保存するファイルの保存先です（X の投稿から保存する画像・動画は、保存のたびに場所を選びます）。',
              'Save location for files downloaded from Web tiles (photos and videos saved from X posts still prompt each time).',
            )}
      </p>
      {settings && (
        <>
          <div className="row">
            <strong>{settings.system ? t('システム既定', 'System default') : t('保存先', 'Location')}</strong>
            <button className="secondary" disabled={busy} onClick={() => update('choose')}>
              {t('保存先を変更', 'Change location')}
            </button>
            {!settings.system && (
              <button className="secondary" disabled={busy} onClick={() => update('reset')}>
                {t('システム既定に戻す', 'Use system default')}
              </button>
            )}
          </div>
          <p className="hint path">{settings.folder}</p>
          <Switch
            label={t(
              'ダウンロードのたびに保存場所を選ぶ',
              'Ask where to save each file before downloading',
            )}
            detail={t(
              'オフでも、実行ファイル（.exe など）やページが自動でダウンロードするファイルは、保存前に確認します。',
              'Even when off, the app prompts before saving executables or files a page downloads automatically.',
            )}
            disabled={busy}
            checked={settings.ask}
            change={(ask) => update(ask ? 'ask' : 'direct')}
          />
        </>
      )}
      {failed && (
        <p role="alert">{t('ダウンロード設定を更新できませんでした。', 'Could not update download settings.')}</p>
      )}
    </section>
  )
}

function Addons({
  profiles,
  openStore,
  air,
}: {
  profiles: Profile[]
  openStore: (shift: boolean) => void
  air: boolean
}) {
  const t = useText()
  const [url, setUrl] = useState('')
  const [store, setStore] = useState('')
  const { items, error, busy, run } = useAddons()
  return (
    <>
      <p className="hint">
        {air
          ? t(
              'Air は Manifest V3 の拡張機能に対応しています。一部の Chrome 向け機能は使えません。拡張機能は有効にした画面の内容やログイン状態を読み取れるため、信頼できるものだけを追加してください。',
              'Air supports Manifest V3 extensions. Some Chrome features are unavailable. Install only extensions you trust. They can read page content and sign-in state where enabled.',
            )
          : t(
              '信頼できる拡張機能だけを追加してください（オンにした画面の内容やログイン状態を読み取れます）。解凍した拡張機能のフォルダーをこの中に置いてアプリを開き直しても追加できます。',
              'Only install extensions you trust (they can read pages and sign-in state where enabled). Unpacked extension folders placed here also load after you restart.',
            )}
      </p>
      <button className="secondary" disabled={busy} onClick={() => run({ action: 'folder' })}>
        <FolderOpen size={16} />
        {air ? t('フォルダーから追加', 'Add from folder') : t('拡張機能フォルダー', 'Extensions folder')}
      </button>
      <section>
        <h3>{t('Chrome ウェブストアから追加', 'Install from Chrome Web Store')}</h3>
        <div className="extension-store">
          <button
            hidden={!window.deck.capabilities.desktop}
            className="secondary"
            onClick={(event) => openStore(event.shiftKey)}
          >
            {t('Chromeウェブストアを開く', 'Open Chrome Web Store')}
          </button>
          <div className="row">
            <input
              data-search-focus
              aria-label={t('ストアの拡張機能 URL', 'Store extension URL')}
              placeholder="https://chromewebstore.google.com/detail/…"
              value={store}
              onChange={(e) => setStore(e.target.value)}
            />
            <button
              className="primary"
              disabled={!chromeStoreId(store) || busy}
              onClick={() => run({ action: 'install', key: store.trim() })}
            >
              {t('追加', 'Add')}
            </button>
          </div>
        </div>
      </section>
      <p className="hint">
        {store.trim() && !chromeStoreId(store)
          ? t(
              'Chrome ウェブストアの拡張機能ページの URL を入力してください。',
              'Enter the URL of a Chrome Web Store extension page.',
            )
          : t(
              '追加後に使用するアカウントを選べます。一部の拡張機能は動作しません。',
              'Choose accounts after installation. Some extensions may not work.',
            )}
      </p>
      <section>
        <h3>{t('GitHub Releases から追加', 'Install from GitHub Releases')}</h3>
        <p className="hint">
          {t(
            'リポジトリの URL を入力してください。最新リリースの ZIP または CRX ファイルから追加します。',
            'Enter the repository URL to install a ZIP or CRX file from its latest release.',
          )}
        </p>
        <div className="row">
          <input
            aria-label={t('GitHub リポジトリの URL', 'GitHub repository URL')}
            placeholder="https://github.com/owner/repo"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <button className="primary" disabled={!url || busy} onClick={() => run({ action: 'install', key: url })}>
            {t('追加', 'Add')}
          </button>
        </div>
      </section>
      {busy && <p role="status">{t('処理中…', 'Working…')}</p>}
      {error && <p className="error">{error}</p>}
      {items.map((i) => (
        <section key={i.key} className="addon">
          <div className="line">
            <strong>
              {i.name} <small>v{i.version}</small>
            </strong>
            <IconButton
              icon={Trash2}
              label={t('削除', 'Remove')}
              onClick={() => run({ action: 'remove', key: i.key })}
            />
          </div>
          {i.error && <p className="error">{addonErrorMessage(i.error, t('ja', 'en') === 'en')}</p>}
          <small>{i.permissions}</small>
          {profiles.map((p) => (
            <div className="row" key={p.id}>
              <Switch
                label={p.name}
                checked={i.profiles[p.id] ?? i.defaultOn}
                disabled={busy}
                change={(value) => run({ action: 'toggle', profile: p.id, value, key: i.key })}
              />
              {i.options && (
                <button
                  className="secondary"
                  disabled={busy || (air && !(i.profiles[p.id] ?? i.defaultOn))}
                  onClick={() => run({ action: 'options', profile: p.id, key: i.key })}
                >
                  {t('設定', 'Options')}
                </button>
              )}
            </div>
          ))}
          <WebAddonControls item={i} busy={busy} run={run} settings air={air} />
          {(i.repo || i.storeId) && (
            <>
              <Switch
                label={t('自動更新', 'Automatic updates')}
                checked={!!i.autoUpdate}
                disabled={busy}
                change={(value) => run({ action: 'autoUpdate', key: i.key, value })}
              />
              <p className="hint">
                {t(
                  '1 日ごとに新しい版がないか確認し、できること（権限）が変わるときだけ確認画面を出します。',
                  'Checks daily for updates and asks only when requested permissions change.',
                )}
              </p>
            </>
          )}
          <Switch
            label={t('新しいアカウントで有効', 'Enable for new accounts')}
            checked={i.defaultOn}
            change={(value) => run({ action: 'default', value, key: i.key })}
          />
          <div className="row">
            {i.homepage && (
              <button
                className="link"
                onClick={(event) => window.deck.link(i.homepage!, undefined, event.shiftKey)}
              >
                {t('ホームページ', 'Homepage')}
              </button>
            )}
            {i.store && (
              <button className="link" onClick={(event) => window.deck.link(i.store!, undefined, event.shiftKey)}>
                Chrome Web Store
              </button>
            )}
            {i.repo && (
              <button
                className="link"
                onClick={(event) => window.deck.link('https://github.com/' + i.repo, undefined, event.shiftKey)}
              >
                {i.repo}
              </button>
            )}
            {(i.repo || i.storeId) && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => run({ action: i.available ? 'update' : 'check', key: i.key })}
              >
                {i.available
                  ? t('更新 ', 'Update ') + i.available
                  : i.available === ''
                    ? t('最新版', 'Up to date')
                    : t('更新を確認', 'Check updates')}
              </button>
            )}
          </div>
        </section>
      ))}
    </>
  )
}
interface SettingsProps {
  state: State
  update: string
  setUpdate: (value: string) => void
  frontDeck?: string
  open: string[]
  navigate: (deck: string, separate?: boolean) => void
  change: (action: Change) => Promise<boolean>
  info: Info
  close: () => void
  login: () => void
  create: (profile: string, next: ProfileDestination) => Promise<void>
  storage: () => void
  first: SettingsPage
  notify: (m: string, undo?: (send: SettingsProps['change']) => void) => void
}

function Decks({
  state,
  frontDeck,
  change,
  navigate,
  open,
  newDeckProfile,
  renameDeck,
}: Pick<SettingsProps, 'state' | 'change' | 'navigate' | 'open' | 'frontDeck'> &
  Pick<SettingsPage, 'newDeckProfile' | 'renameDeck'>) {
  const renaming = state.decks.find((d) => d.id === renameDeck)
  const [title, setTitle] = useState(renaming?.title ?? '')
  const [edit, setEdit] = useState(renaming?.id ?? '')
  const [confirm, setConfirm] = useState('')
  const [profile, setProfile] = useState(newDeckProfile)
  const primary = state.profiles.some((p) => p.id === profile) ? profile : undefined
  const t = useText()
  function form() {
    return (
      <form
        className="row deck-entry"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          const key = edit || id()
          const name = title.trim()
          void change(
            edit
              ? { type: 'rename-deck', id: key, title: name }
              : { type: 'create-deck', id: key, title: name, primary },
          ).then((ok) => {
            if (!ok) return
            setTitle('')
            setEdit('')
            if (!edit) navigate(key)
          })
        }}
      >
        <input
          className="grow"
          data-search-focus
          autoFocus={!!edit || !!newDeckProfile}
          maxLength={40}
          aria-label={t('デッキ名', 'Deck name')}
          placeholder={t('デッキ名', 'Deck name')}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button className="primary" disabled={!title.trim()}>
          {!edit && <Plus size={16} />}
          {edit ? t('保存', 'Save') : t('作成', 'Create')}
        </button>
        {edit && (
          <IconButton
            icon={X}
            label={t('キャンセル', 'Cancel')}
            onClick={() => {
              setEdit('')
              setTitle('')
            }}
          />
        )}
      </form>
    )
  }
  return (
    <>
      {state.decks.map((d, i) => {
        const label = d.title || t('メインデッキ', 'Main deck')
        const account = state.profiles.find((p) => p.id === d.primary) ?? demo
        const opened = open.includes(d.id)
        const move = (to: number) => change({ type: 'move-deck', id: d.id, to })
        return (
          <div className="line manage-deck" key={d.id}>
            {edit === d.id ? (
              form()
            ) : (
              <>
                <div className={'deck-target ' + (frontDeck === d.id ? 'on' : '')}>
                  <div className="grow">
                    <div className="row deck-heading">
                      <button
                        className="switch-deck"
                        aria-current={frontDeck === d.id || undefined}
                        onClick={() => navigate(d.id)}
                        title={label}
                        aria-label={label}
                      >
                        <Badge profile={account} />
                        <b>{label}</b>
                      </button>
                      {confirm !== d.id && (
                        <IconButton
                          className="rename-deck"
                          icon={Pencil}
                          size={15}
                          label={t(label + ' の名前を変更', 'Rename ' + label)}
                          onClick={() => {
                            setEdit(d.id)
                            setTitle(d.title)
                            setConfirm('')
                          }}
                        />
                      )}
                    </div>
                    <small>
                      {account.name} · {d.columns.length} {t('タイル', 'tiles')}
                    </small>
                  </div>
                  {(window.deck.capabilities.desktop || window.deck.capabilities.openDeck) && confirm !== d.id && (
                    <IconButton
                      icon={opened ? BringToFront : AppWindow}
                      label={
                        opened
                          ? t(label + ' を前面に表示', 'Bring ' + label + ' to front')
                          : t(label + ' を別ウィンドウで開く', 'Open ' + label + ' in a new window')
                      }
                      onClick={() => navigate(d.id, true)}
                    />
                  )}
                </div>
                {confirm === d.id ? (
                  <>
                    <button
                      className="danger"
                      onClick={() => void change({ type: 'remove-deck', id: d.id }).then(() => setConfirm(''))}
                    >
                      {t('タイルごと削除', 'Remove with tiles')}
                    </button>
                    <IconButton label={t('キャンセル', 'Cancel')} icon={X} onClick={() => setConfirm('')} />
                  </>
                ) : (
                  <>
                    <IconButton
                      icon={ArrowUp}
                      label={t(label + ' を上へ移動', 'Move ' + label + ' up')}
                      disabled={i === 0}
                      onClick={() => move(i - 1)}
                    />
                    <IconButton
                      icon={ArrowDown}
                      label={t(label + ' を下へ移動', 'Move ' + label + ' down')}
                      disabled={i === state.decks.length - 1}
                      onClick={() => move(i + 1)}
                    />
                    <IconButton
                      icon={Trash2}
                      label={t('削除', 'Delete')}
                      disabled={state.decks.length === 1}
                      onClick={() => setConfirm(d.id)}
                    />
                  </>
                )}
              </>
            )}
          </div>
        )
      })}
      {!edit && (
        <section className="deck-create">
          <h3>{t('新規デッキを作成', 'Create a deck')}</h3>
          {state.profiles.length > 0 && (
            <div className="row">
              <span>{t('メインアカウント', 'Primary account')}</span>
              <Profiles items={state.profiles} value={primary ?? state.primary} change={setProfile} />
            </div>
          )}
          {form()}
        </section>
      )}
    </>
  )
}

function SavedSearches({ state, profile, change }: Pick<SettingsProps, 'state' | 'change'> & { profile: string }) {
  const t = useText()
  const [previous, edit] = useState('')
  const searches = searchesFor(state, profile)
  const current = searches.includes(previous) ? previous : ''
  const params = current ? new URL(current).searchParams : undefined
  const full = searches.length >= savedSearchLimit
  return (
    <section className="saved-searches">
      <h3>{t('保存済み検索', 'Saved searches')}</h3>
      <small>
        {t(
          '検索条件はこのアプリだけに保存され、X の保存済み検索とは同期しません。変更はすぐに保存されます。',
          'Stored only in this app (not synced with X). Changes save immediately.',
        )}
      </small>
      {full && (
        <small role="status">
          {t(
            `保存上限の${savedSearchLimit}件に達しました。入れ替える検索条件を編集または削除してください。`,
            `You have reached the limit of ${savedSearchLimit} saved searches. Edit or delete a search to replace it.`,
          )}
        </small>
      )}
      <form
        key={current}
        className="row"
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget
          const data = new FormData(form)
          const query = String(data.get('query')).trim()
          if (!query) return
          const url = new URL(current || queryUrl(query))
          url.searchParams.set('q', query)
          if (data.get('order') === 'top') url.searchParams.delete('f')
          else url.searchParams.set('f', String(data.get('order')))
          if (await change({ type: 'saved-search', profile, previous: current, url: url.href })) {
            form.reset()
            edit('')
          }
        }}
      >
        <input
          required
          autoFocus={!!current}
          name="query"
          placeholder={t('キーワード', 'Keywords')}
          aria-label={t('検索条件', 'Search query')}
          defaultValue={params?.get('q') ?? ''}
        />
        <select
          name="order"
          aria-label={t('並び順', 'Order')}
          defaultValue={params?.get('f') ?? (current ? 'top' : 'live')}
        >
          <option value="live">{t('最新', 'Latest')}</option>
          <option value="top">{t('話題', 'Top')}</option>
          {params?.get('f') && !['top', 'live'].includes(params.get('f')!) && (
            <option value={params.get('f')!}>{params.get('f')}</option>
          )}
        </select>
        <button className="secondary" disabled={full && !current}>
          {current ? t('更新', 'Update') : t('追加', 'Add')}
        </button>
        {current && <IconButton icon={X} label={t('キャンセル', 'Cancel')} onClick={() => edit('')} />}
      </form>
      {searches.map((url) => {
        const p = new URL(url).searchParams
        return (
          <div className="line" key={url}>
            <span className="grow">
              {p.get('q')}
              <small>{p.get('f') === 'live' ? t('最新', 'Latest') : p.get('f') || t('話題', 'Top')}</small>
            </span>
            <IconButton icon={Pencil} label={t('編集', 'Edit')} onClick={() => edit(url)} />
            <IconButton
              icon={Trash2}
              label={t('削除', 'Delete')}
              onClick={() => change({ type: 'saved-search', profile, previous: url })}
            />
          </div>
        )
      })}
    </section>
  )
}

function TileDefaults({
  state,
  change,
  notify,
  profile,
}: Pick<SettingsProps, 'state' | 'change' | 'notify'> & { profile?: Profile }) {
  const t = useText()
  const defaults = tileDefaults(state.prefs.defaults, profile)
  const level = profile ? 'account' : 'default'
  const local: LocalSettings | undefined = profile && {
    level: 'account',
    values: overridesOf(profile),
    save: (overrides) => void change({ type: 'profile', id: profile.id, patch: { overrides } }),
  }
  const tiles = profile ? accountTileOverrides(state, profile.id) : []
  const decks = new Set(tiles.map((tile) => tile.deck)).size
  async function applyToTiles() {
    if (!profile || !(await change({ type: 'apply-account-defaults', id: profile.id, tiles }))) return
    notify(t('このアカウントの全タイルに適用しました', 'Applied to all tiles for this account'), (send) => {
      void send({ type: 'restore-account-overrides', id: profile.id, tiles })
    })
  }
  function save(patch: Values) {
    if (local) updateLocal(local, patch)
    else {
      const { display, ...rest } = patch
      void change({ type: 'preferences', patch: { defaults: { ...defaults, ...display, ...rest } } })
    }
  }
  return (
    <>
      <p className="hint">
        {profile
          ? t(
              '変更していないセクションには、アプリ全体の既定値が適用されます。変更はすぐに保存されます。',
              'Unchanged sections follow the global defaults. Changes save immediately.',
            )
          : t(
              'アカウントやタイルで個別に変更していないセクションに、すぐに反映されます。',
              'Changes apply immediately to sections that still use global defaults in each account and tile.',
            )}
      </p>
      <DisplayFields
        defaults
        local={local}
        value={defaults}
        set={(next) => save({ display: displayOptions(next) })}
      />
      <RefreshInterval
        defaults
        local={local}
        value={defaults.refreshSeconds}
        change={(refreshSeconds) => save({ refreshSeconds })}
      />
      <ImageFields level={level} local={local} value={defaults.images} set={(images) => save({ images })} />
      <FilterFields level={level} local={local} value={defaults.filter} set={(filter) => save({ filter })} />
      {profile && (
        <p className="hint">
          {tiles.length > 0
            ? t(
                `${decks} 個のデッキで、個別設定している ${tiles.length} 枚のタイルの画像と絞り込みをこのアカウントの既定値に戻します。`,
                `Reset custom images and filters to account defaults for ${tiles.length} ${tiles.length === 1 ? 'tile' : 'tiles'} in ${decks} ${decks === 1 ? 'deck' : 'decks'}.`,
              )
            : t(
                'すべてのタイルがこのアカウントの画像・絞り込み設定を使っています。',
                'All tiles for this account already use these image and filter settings.',
              )}
        </p>
      )}
      {profile && (
        <button
          type="button"
          className="secondary wide apply-account-defaults"
          disabled={!tiles.length}
          onClick={() => void applyToTiles()}
        >
          {t(
            '個別設定のタイルの画像と絞り込みをこの設定に戻す',
            'Reset custom tile images and filters to these defaults',
          )}
        </button>
      )}
      <SnoozeTopics
        local={local}
        value={local?.values.active.snoozedTopics ?? state.prefs.defaultSnoozedTopics}
        set={(defaultSnoozedTopics) => change({ type: 'preferences', patch: { defaultSnoozedTopics } })}
      />
    </>
  )
}

const standard = initialPrefs
const accountSections = [
  ['profile', 'プロフィール', 'Profile'],
  ['tiles', 'タイルの既定値', 'Tile defaults'],
  ['searches', '保存済み検索', 'Saved searches'],
] as const
type AccountSection = (typeof accountSections)[number][0]

export function Settings({
  update,
  setUpdate,
  state,
  frontDeck,
  open,
  navigate,
  change,
  info,
  close,
  login,
  create,
  storage,
  first,
  notify,
}: SettingsProps) {
  const t = useText()
  const [target, setPage] = useState<SettingsPage & Partial<SearchTarget>>(first)
  const { page = pages.general, newDeckProfile, find, guide } = target
  const [edit, setEdit] = useState(first.edit?.id)
  const [section, setSection] = useState<AccountSection>('profile')
  const [deleting, setDeleting] = useState(false)
  // Unfinished words survive a visit to another page.
  const [drafts, setDrafts] = useState<WordDrafts>({})
  const editing = page === pages.accounts ? state.profiles.find((p) => p.id === edit) : undefined
  const body = useRef<HTMLDivElement>(null)
  const refreshHeading = useRef<HTMLHeadingElement>(null)
  const p = state.prefs
  const [families, setFamilies] = useState<string[]>()
  const kind = p.siteFont
  const chosen = kind && p.siteFontFamilies?.[kind]
  useEffect(() => {
    if (page !== pages.appearance || !kind || families) return
    const local = window as Window & { queryLocalFonts?: () => Promise<{ family: string }[]> }
    if (!local.queryLocalFonts) return setFamilies([])
    local.queryLocalFonts().then(
      (fonts) => setFamilies([...new Set(fonts.map((font) => font.family))].sort((a, b) => a.localeCompare(b))),
      () => setFamilies([]),
    )
  }, [page, kind, families])
  const pref = (patch: Partial<Preferences>) => change({ type: 'preferences', patch })
  const tabs = [
    [pages.general, Settings2, t('全般', 'General')],
    [pages.appearance, PanelsTopLeft, t('表示', 'Appearance')],
    [pages.refresh, RefreshCw, t('更新と通信', 'Refresh and network')],
    [pages.filters, Filter, t('フィルター', 'Filters')],
    [pages.links, Link2, t('リンクとダウンロード', 'Links and downloads')],
    [pages.tiles, Columns2, t('タイルの既定値', 'Tile defaults')],
    [pages.accounts, UserRound, t('アカウント', 'Accounts')],
    [pages.decks, Layers, t('デッキの管理', 'Manage decks')],
    [pages.shortcuts, Keyboard, t('ショートカットキー', 'Shortcuts')],
    [pages.extensions, Puzzle, t('拡張機能', 'Extensions')],
    [pages.data, Database, t('データ管理', 'Data')],
    [pages.about, InfoIcon, t('バージョン情報', 'About')],
  ] as const
  const shown = tabs.filter(
    ([id]) =>
      (id !== pages.extensions || window.deck.capabilities.extensions) &&
      (id !== pages.data || (window.deck.capabilities.storage && info.storage)),
  )
  const interval = t('更新間隔（秒）', 'Refresh interval (seconds)')
  function visit(next: SearchTarget) {
    setPage(next)
    setEdit(undefined)
    setDeleting(false)
  }
  function resetButton(keys: (keyof Preferences)[]) {
    const changed = keys.filter((key) => key in p && JSON.stringify(p[key]) !== JSON.stringify(standard[key]))
    const patch = (from: Preferences) => Object.fromEntries(changed.map((key) => [key, from[key]]))
    return (
      <button
        type="button"
        className="link reset-page"
        disabled={!changed.length}
        onClick={async () => {
          const before = patch(p)
          if (await pref(patch(standard)))
            notify(
              t('既定に戻しました', 'Reset to defaults'),
              (send) => void send({ type: 'preferences', patch: before }),
            )
        }}
      >
        {t('このページの設定を既定に戻す', 'Reset this page to defaults')}
      </button>
    )
  }
  const { help, desktop } = window.deck.capabilities
  const [phase, format, version] = update.split(' ')
  async function tool(k: string, shift = false) {
    try {
      if (k === 'portable') setUpdate('downloading')
      if (k === 'restart') setUpdate('installing')
      if (k === 'updates') setUpdate('checking')
      const result = await (help ? help(k) : desktop?.tools(k, shift))
      if (k === 'chrome-store') return close()
      if (result === 'saved') notify(t('設定を保存しました', 'Settings exported'))
      else if (result === 'copied') notify(t('環境情報をコピーしました', 'System details copied'))
      else if (result === 'unavailable') notify(t('ライセンスファイルが見つかりません', 'License file not found'))
      else if (result && (k === 'updates' || k === 'portable' || k === 'restart')) setUpdate(result)
      else if (result === 'failed') notify(t('操作に失敗しました', 'Operation failed'))
      else if (result) notify(result)
    } catch {
      if (k === 'updates' || k === 'portable' || k === 'restart') setUpdate('failed')
      notify(t('操作に失敗しました', 'Operation failed'))
    }
  }
  useEffect(() => {
    // The gear names no page. It only brings this window forward.
    if (first.page === undefined) return
    setPage(first)
    setEdit(first.edit?.id)
    setSection('profile')
    setDeleting(false)
  }, [first])
  useLayoutEffect(() => {
    if (target.section !== 'refresh') return
    refreshHeading.current?.focus({ preventScroll: true })
    refreshHeading.current?.scrollIntoView({ block: 'start' })
  }, [target])
  useEffect(() => {
    if (!find) return
    const showSwitch = find === interval && !body.current!.querySelector('#refresh-seconds')
    return revealSetting(body.current!, showSwitch ? t('自動更新する', 'Refresh automatically') : find)
  }, [target])
  const accountGuide = typeof guide === 'string'
  return (
    <Modal title={t('設定', 'Settings')} close={close} className="settings">
      <nav>
        <SettingsSearch available={shown.map(([id]) => id)} titles={tabs} info={info} visit={visit} />
        {shown.map(([id, Icon, title]) => (
          <button key={id} className={page === id ? 'on' : ''} onClick={() => visit({ page: id })}>
            <Icon size={17} />
            {title}
          </button>
        ))}
      </nav>
      <div
        className="settings-body"
        ref={body}
        key={page + '/' + (editing ? editing.id + '/' + section : '') + '/' + deleting}
      >
        {editing ? (
          <div className="account-heading">
            <IconButton
              icon={ArrowLeft}
              label={t('アカウントの一覧に戻る', 'Back to accounts')}
              onClick={() => {
                setEdit(undefined)
                setDeleting(false)
              }}
            />
            <Badge profile={editing} />
            <h2>
              {editing.name}
              {editing.handle && editing.name !== '@' + editing.handle && <small>@{editing.handle}</small>}
            </h2>
          </div>
        ) : page === pages.shortcuts ? (
          <section className="shortcut-settings">
            <h2>{tabs.find(([id]) => id === page)?.[2]}</h2>
            <ShortcutSettings shortcuts={p.shortcuts} save={(shortcuts) => pref({ shortcuts })} />
          </section>
        ) : (
          <h2>{tabs.find(([id]) => id === page)?.[2]}</h2>
        )}
        {guide && !editing && !(guide === 'searches' && !state.profiles.length) && (
          <section className="search-guide">
            <h3>{find}</h3>
            {accountGuide ? (
              <>
                <p className="hint">
                  {!state.profiles.length
                    ? t('ログイン中のアカウントはありません。', 'No accounts are signed in.')
                    : guide === 'profile'
                      ? t(
                          '対象を選び、プロフィールの下にある「アカウントを削除」を押します。',
                          'Choose an account, then select Remove account below its profile.',
                        )
                      : t('設定するアカウントを選んでください。', 'Choose an account.')}
                </p>
                {state.profiles.map((profile) => (
                  <button
                    key={profile.id}
                    className="account-option wide"
                    onClick={() => {
                      setEdit(profile.id)
                      setSection(guide)
                      setPage({ page, find: guide === 'tiles' ? interval : find })
                    }}
                  >
                    <Badge profile={profile} />
                    <span>
                      {profile.name}
                      {profile.handle && profile.name !== '@' + profile.handle && <small>@{profile.handle}</small>}
                    </span>
                  </button>
                ))}
              </>
            ) : (
              <p className="hint">{t(...guide)}</p>
            )}
          </section>
        )}
        {page === pages.general && (
          <>
            <label className="line">
              {t('言語', 'Language')}
              <select value={p.language} onChange={(e) => pref({ language: e.target.value as Language })}>
                <option value="ja">日本語</option>
                <option value="en">English</option>
                <option value="system">{t('システム', 'System')}</option>
              </select>
            </label>
            <Switch
              label={t('スクロールしたタイルを自動で選ぶ', 'Select tile on scroll')}
              detail={t(
                'マウスホイールで縦に動かしたタイルを選びます。Windows と macOS では、他のウィンドウでそのタイルの半分以上が隠れているときだけデッキを手前に出します。',
                'Scrolling vertically selects that tile. On Windows and macOS, scrolling brings the deck forward only when other windows cover at least half of the tile.',
              )}
              checked={p.activateOnScroll}
              change={(activateOnScroll) => pref({ activateOnScroll })}
            />
            <h3>{t('投稿', 'Posting')}</h3>
            <Switch
              label={t('投稿画面を裏で開いておく', 'Keep composer preloaded')}
              detail={t(
                '「ポスト」を押したときにすぐ開けるよう、見えない状態で待機させます。開いているデッキの数だけメモリを多めに使います。',
                'Keeps a hidden compose window ready so posting opens instantly. Uses extra memory for each open deck.',
              )}
              checked={p.warm}
              change={(warm) => pref({ warm })}
            />
            <Switch
              label={t(
                '投稿したあとメインアカウントに戻す',
                'Return to the deck’s primary account after posting',
              )}
              detail={t(
                'オフにすると、そのデッキで最後に投稿したアカウントが次も選ばれます。',
                'When off, the composer remembers the last account you posted from in each deck.',
              )}
              checked={p.reset}
              change={(reset) => pref({ reset })}
            />
            <h3>{t('描画', 'Rendering')}</h3>
            <Switch
              label={t('ハードウェアアクセラレーションを使用する', 'Use hardware acceleration (GPU)')}
              detail={t(
                'GPU で画面を描画します。表示が乱れたり動作が不安定になったりする場合はオフにしてください。変更はアプリの再起動後に反映されます。',
                'Uses the GPU to render the screen. Turn this off if the display glitches or the app becomes unstable. Restart the app to apply the change.',
              )}
              checked={p.hardwareAcceleration ?? true}
              change={(hardwareAcceleration) => pref({ hardwareAcceleration })}
            />
            {resetButton(['language', 'activateOnScroll', 'warm', 'reset', 'hardwareAcceleration'])}
          </>
        )}
        {page === pages.appearance && (
          <>
            <label className="line">
              {t('テーマ', 'Theme')}
              <select value={p.theme} onChange={(e) => pref({ theme: e.target.value as Theme })}>
                <option value="dark">{t('ダーク', 'Dark')}</option>
                <option value="light">{t('ライト', 'Light')}</option>
                <option value="system">{t('システム', 'System')}</option>
              </select>
            </label>
            <div className="line font-setting">
              <label htmlFor="page-zoom">
                {t('ページ倍率', 'Page zoom')}
                <small>
                  {t(
                    'X の画面全体（ボタンや画像も含む）の大きさ。Webタイルは対象外です',
                    'Entire X page including buttons and images (does not affect Web tiles)',
                  )}
                </small>
              </label>
              <div className="row">
                <input
                  id="page-zoom"
                  type="range"
                  min={50}
                  max={200}
                  step={5}
                  value={p.pageZoom ?? 100}
                  onChange={(e) => pref({ pageZoom: Number(e.target.value) })}
                />
                <output htmlFor="page-zoom">{p.pageZoom ?? 100}%</output>
                <button
                  className="chip"
                  disabled={(p.pageZoom ?? 100) === 100}
                  onClick={() => pref({ pageZoom: 100 })}
                >
                  {t('標準に戻す', 'Reset')}
                </button>
              </div>
            </div>
            <div className="line font-setting">
              <label htmlFor="post-size">
                {t('文字の大きさ', 'Text size')}
                <small>{t('タイル名とポスト本文の文字だけ', 'Tile titles and post text only')}</small>
              </label>
              <div className="row">
                <span aria-hidden="true" style={{ fontSize: p.fontSize || 15 }}>
                  Aa
                </span>
                <input
                  id="post-size"
                  type="range"
                  min={12}
                  max={24}
                  value={p.fontSize ?? 15}
                  onChange={(e) => pref({ fontSize: Number(e.target.value) })}
                />
                <output htmlFor="post-size">{p.fontSize ? p.fontSize + ' px' : t('標準', 'Default')}</output>
                <button
                  className="chip"
                  disabled={p.fontSize === undefined}
                  onClick={() => pref({ fontSize: undefined })}
                >
                  {t('標準に戻す', 'Reset')}
                </button>
              </div>
            </div>
            <div className="line">
              <label htmlFor="site-font">
                {t('フォント', 'Font')}
                <small>{t('X のタイルと検索結果のみ（Webタイルは対象外）', 'X tiles and search results only')}</small>
              </label>
              <select
                id="site-font"
                value={p.siteFont ?? ''}
                onChange={(e) => pref({ siteFont: (e.target.value || undefined) as Preferences['siteFont'] })}
              >
                <option value="">{t('X の標準', 'X default')}</option>
                {Object.entries(siteFonts).map(([key, font]) => (
                  <option key={key} value={key}>
                    {t(font.ja, font.en)}
                  </option>
                ))}
              </select>
            </div>
            {kind && (
              <label className="line">
                <span>
                  {t(siteFonts[kind].ja, siteFonts[kind].en)}
                  <small>
                    {families?.length === 0
                      ? t('フォント一覧を取得できませんでした', 'Could not load installed fonts')
                      : t('インストール済みのフォント', 'Installed fonts')}
                  </small>
                </span>
                <select
                  id="site-font-family"
                  style={{ maxWidth: '55%' }}
                  value={chosen ?? ''}
                  onChange={(e) => pref({ siteFontFamilies: { ...p.siteFontFamilies, [kind]: e.target.value } })}
                >
                  <option value="">{t('標準', 'Default')}</option>
                  {chosen && !families?.includes(chosen) && <option value={chosen}>{chosen}</option>}
                  {families?.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <h3>{t('ポスト', 'Posts')}</h3>
            <Switch
              label={t('ポストの文章をアイコンの下まで広げる', 'Extend post text under avatars')}
              detail={t(
                'アイコンの下まで本文や画像を広げます。幅を自動調整する列の最小幅が 48 px 狭くなります。',
                'Extends text and media under avatars and reduces the minimum width of automatic columns by 48 px.',
              )}
              checked={p.widePostText}
              change={(widePostText) => pref({ widePostText })}
            />
            <Switch
              label={t('画像と動画の拡大', 'Enlarge photos and videos')}
              detail={t(
                '拡大ボタンを表示し、X で画像や全画面動画を開くとタイルを広げます。',
                'Show the enlarge button and expand the tile for photos and fullscreen video on X.',
              )}
              checked={p.mediaViewer}
              change={(mediaViewer) => pref({ mediaViewer, download: mediaViewer && p.download })}
            />
            {p.mediaViewer && (
              <Switch
                label={t('拡大画面に保存ボタンを表示', 'Save buttons in the media viewer')}
                detail={t(
                  '拡大した画像や動画、動画の今の 1 コマを保存できます。',
                  'Save enlarged photos, videos, or a snapshot of the current video frame.',
                )}
                checked={p.download}
                change={(download) => pref({ download })}
              />
            )}
            <Switch
              label={t('その人の直前の投稿を調べるボタンを表示', 'Show button to find earlier posts')}
              detail={t(
                '投稿時刻の横に検索ボタンを付けます。押すと、その投稿者が直前にしたポストやリポストを一覧で開きます。',
                'Adds a search button next to each timestamp to show that author’s earlier posts and reposts.',
              )}
              checked={p.prior}
              change={(prior) => pref({ prior })}
            />
            {resetButton([
              'theme',
              'pageZoom',
              'fontSize',
              'siteFont',
              'siteFontFamilies',
              'widePostText',
              'mediaViewer',
              'download',
              'prior',
            ])}
          </>
        )}
        {page === pages.refresh && (
          <>
            <h3 ref={refreshHeading} tabIndex={-1}>
              {t('タイムラインの自動更新', 'Timeline auto refresh')}
            </h3>
            <div className="line">
              <span>
                {t('更新間隔の既定値', 'Default refresh interval')}
                <small>
                  {p.defaults.refreshSeconds
                    ? p.defaults.refreshSeconds + t(' 秒', ' seconds')
                    : t('自動更新はオフ', 'Auto refresh is off')}
                </small>
              </span>
              <button className="link" onClick={() => visit({ page: pages.tiles, find: interval })}>
                {t('タイルの既定値で変更', 'Change in tile defaults')}
              </button>
            </div>
            <div className="line">
              <label htmlFor="idle-minutes">
                {t(
                  '操作しないときに自動更新を止めるまでの時間（分）',
                  'Pause automatic refresh after inactivity (minutes)',
                )}
                <small>
                  {t(
                    '0 にすると無操作による一時停止を無効にします。マウスを動かすかキーを押すと再開します。',
                    'Set to 0 to disable this pause. Move the mouse or press a key anywhere on this computer to resume.',
                  )}
                </small>
              </label>
              <NumberField
                id="idle-minutes"
                min={0}
                value={p.idleMinutes}
                change={(idleMinutes) => pref({ idleMinutes })}
                initial={standard.idleMinutes}
              />
            </div>
            <div className="line">
              <label htmlFor="rate-reserve">
                {t('X のレート制限のうち手動操作用に残す割合（%）', 'Rate limit reserve (%)')}
                <small>
                  {info.rateMonitoring && info.rateMonitoring !== 'native'
                    ? t(
                        '残り回数を取得できないときは、設定した間隔で更新します。手動操作用の分は確保できません。',
                        'When X does not report the remaining requests, the app uses your refresh interval without reserving requests for manual use.',
                      )
                    : t(
                        'X は一定時間に読み込める回数を制限しています。0% では手動操作用の枠を確保せず、100% では自動更新を停止します。',
                        'Reserve this share of each X rate limit for manual browsing. At 0%, no requests are reserved. At 100%, automatic refresh stops.',
                      )}
                </small>
              </label>
              <NumberField
                id="rate-reserve"
                min={0}
                max={100}
                value={p.rateReservePercent}
                change={(rateReservePercent) => pref({ rateReservePercent })}
                initial={standard.rateReservePercent}
              />
            </div>
            {(info.runtime.name === 'Electron' || info.runtime.name === 'WebView2') && (
              <Switch
                id="shared-timeline"
                label={t('タイムラインの軽量表示（試験版）', 'Lightweight timelines (experimental)')}
                detail={t(
                  'ホーム・検索・ブックマークでは、同じデッキ内で条件が一致するタイルが X のページを共有し、重複した読み込みを減らします。投稿はタイルごとに絞り込めます。画像や動画は表示しません。国・地域の表示や絞り込みを使うタイルは対象外です。',
                  'Matching Home, Search and Bookmarks tiles in the same deck share one X page to avoid duplicate loads. Each tile can filter posts independently. Images and videos are hidden. Tiles that show or filter by region keep the normal X view.',
                )}
                checked={p.sharedTimeline === true}
                change={(sharedTimeline) => pref({ sharedTimeline })}
              />
            )}
            {resetButton(['idleMinutes', 'rateReservePercent', 'sharedTimeline'])}
          </>
        )}
        {page === pages.filters && (
          <>
            {(['blockedWords', 'allowedWords'] as const).map((list) => (
              <WordSettings
                key={list}
                list={list}
                drafts={drafts}
                setDrafts={setDrafts}
                request={target.addWord === list ? target : undefined}
                state={state}
                change={change}
                notify={notify}
              />
            ))}
            <h3>{t('広告', 'Ads')}</h3>
            <Switch
              label={t('タイムラインと返信欄の広告を非表示', 'Hide ads in timelines and replies')}
              detail={t(
                'X の広告表示を識別できたポストを隠します。X の画面構成や表示言語によっては残ることがあります。',
                'Hide posts that X labels as ads. Some ads may remain depending on X’s layout and language.',
              )}
              checked={p.hideAds}
              change={(hideAds) => pref({ hideAds })}
            />
          </>
        )}
        {page === pages.links && (
          <>
            <h3>{t('リンク', 'Links')}</h3>
            <label className="line">
              {t('リンクを開く場所', 'Open links in')}
              <select
                value={p.preferredBrowser ?? 'default'}
                onChange={(e) => pref({ preferredBrowser: e.target.value === 'web' ? 'web' : 'default' })}
              >
                <option value="default">{t('外部ブラウザ', 'External browser')}</option>
                <option disabled={!window.deck.capabilities.web} value="web">
                  {t('アプリ内のWebタイル', 'Web tile in this app')}
                </option>
              </select>
            </label>
            <BrowserSelect value={p.edge} change={(edge) => pref({ edge })} />
            <p className="hint">
              {t(
                '外部ブラウザで開くと、ブラウザ側のログイン状態が使われます。Webタイルでは、このアプリの中でページを開きます。',
                'External browsers use their own sign-in sessions. Web tiles open pages inside this app.',
              )}
            </p>
            {window.deck.capabilities.downloads && <Downloads />}
            {resetButton(['preferredBrowser', 'edge'])}
          </>
        )}
        {page === pages.tiles && <TileDefaults state={state} change={change} notify={notify} />}
        {page === pages.accounts &&
          (editing ? (
            <>
              {deleting ? (
                <>
                  <h3>
                    {editing.name}
                    {t(' をこのアプリから外しますか？', ' — Remove from this app?')}
                  </h3>
                  <p>
                    {t(
                      'このアプリに保存されているログイン状態、タイル、保存済み検索を削除します。X のアカウント自体は消えません。',
                      'Removes local sign-in data, saved searches and tiles from this app. Your X account itself is not deleted.',
                    )}
                  </p>
                  <div className="row">
                    <button className="secondary" onClick={() => setDeleting(false)}>
                      {t('キャンセル', 'Cancel')}
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        void change({ type: 'remove-profile', id: editing.id })
                        setEdit(undefined)
                        setDeleting(false)
                      }}
                    >
                      {t('削除', 'Remove')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div
                    className="account-sections"
                    role="tablist"
                    aria-label={t('アカウントの設定', 'Account settings')}
                  >
                    {accountSections.map(([key, ja, english]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={section === key}
                        onClick={() => setSection(key)}
                      >
                        {t(ja, english)}
                      </button>
                    ))}
                  </div>
                  {section === 'profile' ? (
                    <>
                      <ProfileFields
                        value={editing}
                        set={({ name, badge, color, edge }) =>
                          void change({ type: 'profile', id: editing.id, patch: { name, badge, color, edge } })
                        }
                      />
                      <p className="hint">{t('変更はすぐに保存されます。', 'Changes save immediately.')}</p>
                      <div className="row account-actions">
                        <ProfileActions valid save={(next) => create(editing.id, next!)} />
                      </div>
                      <button className="link danger-text remove-account" onClick={() => setDeleting(true)}>
                        {t('アカウントを削除', 'Remove account')}
                      </button>
                    </>
                  ) : section === 'tiles' ? (
                    <TileDefaults state={state} change={change} notify={notify} profile={editing} />
                  ) : (
                    <SavedSearches state={state} profile={editing.id} change={change} />
                  )}
                </>
              )}
            </>
          ) : accountGuide && state.profiles.length ? null : (
            <>
              <section>
                <h3>{t('既定のアカウント', 'Default account')}</h3>
                <p className="hint">
                  {t(
                    '新しく作成するデッキのメインアカウントです。既存のデッキではサイドバーから変更できます。',
                    'New decks start with this account. Use the sidebar to change the primary account of an existing deck.',
                  )}
                </p>
                {state.profiles.map((profile) => (
                  <div className="line" key={profile.id}>
                    <AccountOption
                      profile={profile}
                      checked={state.primary === profile.id}
                      select={(id) => change({ type: 'default-profile', id })}
                      defaultLabel={t('既定', 'Default')}
                    />
                    <IconButton
                      label={t('編集', 'Edit')}
                      icon={Pencil}
                      onClick={() => {
                        setEdit(profile.id)
                        setSection('profile')
                      }}
                    />
                  </div>
                ))}
                <button className="secondary wide" onClick={login}>
                  <Plus size={16} />
                  {t('X アカウントを追加', 'Add X account')}
                </button>
              </section>
              <p className="hint">
                {t(
                  'アカウントごとにログイン状態を個別に保存します。',
                  'Each account has a separate browser session.',
                )}
              </p>
              {!state.profiles.length && <SavedSearches state={state} profile={demo.id} change={change} />}
            </>
          ))}
        {page === pages.decks && (
          <Decks
            key={newDeckProfile + '/' + target.renameDeck}
            newDeckProfile={newDeckProfile}
            renameDeck={target.renameDeck}
            frontDeck={frontDeck}
            state={state}
            change={change}
            navigate={navigate}
            open={open}
          />
        )}
        {page === pages.extensions && window.deck.capabilities.extensions && (
          <Addons
            profiles={state.profiles}
            openStore={(shift) => tool('chrome-store', shift)}
            air={info.runtime.name === 'WebView2'}
          />
        )}
        {page === pages.data && window.deck.capabilities.storage && info.storage && (
          <section>
            <h3>{t('設定ファイル', 'Settings file')}</h3>
            <p className="hint path">{info.settingsFile}</p>
            <div className="row">
              <button
                data-tool="folder"
                hidden={!desktop && !help}
                className="secondary"
                onClick={() => tool('folder')}
              >
                <FolderOpen size={16} />
                {t('フォルダーを開く', 'Open folder')}
              </button>
              <button
                id="export-settings"
                hidden={!window.deck.capabilities.desktop && !window.deck.capabilities.storage.exportSettings}
                className="secondary"
                onClick={async () => {
                  const save = window.deck.capabilities.storage?.exportSettings
                  if (!save) return tool('export')
                  try {
                    if (await save()) notify(t('設定を保存しました', 'Settings exported'))
                  } catch {
                    notify(t('設定を保存できませんでした', 'Could not save settings'))
                  }
                }}
              >
                {t('設定をエクスポート（JSON）', 'Export settings (JSON)')}
              </button>
              <button id="open-storage" className="secondary" onClick={storage}>
                {t('保存先と設定の復元', 'Storage and restore')}
              </button>
            </div>
          </section>
        )}
        {page === pages.about && (
          <>
            <div className="row about">
              <img src="mark-64.png" alt="" width={48} />
              <div>
                <strong>
                  {info.runtime.name === 'WebView2' ? 'TimelineDeck Air' : 'TimelineDeck'} {info.version}
                </strong>
                <small>
                  {info.runtime.name} {info.runtime.version} · {info.arch}
                </small>
              </div>
            </div>
            <p>
              {t(
                'X公式Webサイトのタイムラインをタイルとして縦横に並べて読めます。シンプルな画面構成で情報密度を高め、用途別のデッキを複数のウィンドウで同時に閲覧・管理できます。デッキごとにメインアカウントを選び、同じデッキに複数のアカウントのタイムラインを並べられます。',
                'Arrange timelines from the official X website in rows and columns. A simple layout leaves more room for posts. Organize tiles into decks and manage several decks in separate windows. Choose a primary account for each deck and mix timelines from different accounts in the same window.',
              )}
            </p>
            <p>
              {t(
                '禁止・許可ワードと、投稿者の国・地域、ポストの言語を組み合わせて、タイルごとに表示を絞り込めます。X のレート制限に合わせて自動更新の間隔を調整し、手動操作用に残す割合も指定できます。',
                'Filter each tile by author region, post language, and words that hide or allow posts. TimelineDeck adjusts refresh intervals to match X’s rate limits. You can reserve requests for manual browsing.',
              )}
            </p>
            <p className="hint">
              {t(
                '本アプリはX Corp.が提供・公認する製品ではありません。',
                'X Corp. does not provide or endorse this app.',
              )}
            </p>
            {info.feed && (desktop || help) ? (
              <>
                {phase === 'ready' && version && (
                  <p role="status">
                    {t(`バージョン ${version} に更新できます。`, `Version ${version} is ready to install.`)}
                    {format === 'zip' &&
                      (info.runtime.name === 'WebView2'
                        ? t(
                            '新しい版は現在のフォルダーと同じ階層に展開します。次からは新しいフォルダーの Air.exe を開いてください。',
                            ' The new folder will share the same parent directory as the current one. Open Air.exe there next time.',
                          )
                        : t(
                            '新しい版はダウンロードフォルダーに作られます。次からは新しいフォルダーの TimelineDeck.exe を開いてください。',
                            ' The new folder will be created in Downloads. Open TimelineDeck.exe there next time.',
                          ))}
                  </p>
                )}
                <button
                  data-tool="updates"
                  className="secondary"
                  disabled={['checking', 'downloading', 'installing'].includes(update)}
                  onClick={() => tool(phase === 'zip' ? 'portable' : phase === 'ready' ? 'restart' : 'updates')}
                >
                  {update === 'installing'
                    ? t('更新を適用中…', 'Applying update…')
                    : update.startsWith('zip ')
                      ? t('更新して再起動 ', 'Update and restart ') + update.slice(4)
                      : update === 'downloading'
                        ? t('ダウンロード中…', 'Downloading…')
                        : phase === 'ready'
                          ? t('更新して再起動', 'Update and restart')
                          : update === 'current'
                            ? t('最新版です', 'Up to date')
                            : update === 'failed'
                              ? t('再試行', 'Retry')
                              : update === 'checking'
                                ? t('確認中…', 'Checking…')
                                : t('更新を確認', 'Check updates')}
                </button>
              </>
            ) : (
              !info.packageManager && (
                <small>
                  {t(
                    'このビルドでは自動更新に対応していません。',
                    'Automatic updates are not available in this build.',
                  )}
                </small>
              )
            )}
            {info.packageManager && (
              <button
                data-tool="package-update"
                hidden={!desktop && !help}
                className="secondary"
                onClick={() => tool('package-update')}
              >
                {t(info.packageManager + ' で更新', 'Upgrade via ' + info.packageManager)}
              </button>
            )}
            {info.repository && (
              <button
                className="link"
                onClick={(event) =>
                  window.deck.link(
                    'https://github.com/' + info.repository + '/releases',
                    undefined,
                    event.shiftKey,
                  )
                }
              >
                {t('リリースページを開く', 'Open releases')}
              </button>
            )}
            <div className="line">
              <button
                data-tool="feedback"
                hidden={!desktop && !help}
                className="link"
                onClick={(event) => tool('feedback', event.shiftKey)}
              >
                {info.repository
                  ? t('不具合や要望を送る（GitHub を開く）', 'Report an issue on GitHub')
                  : t('不具合報告用に環境情報をコピー', 'Copy system info for feedback')}
              </button>
            </div>
            <button
              data-tool="notices"
              hidden={!desktop && !help}
              className="link"
              onClick={() => tool('notices')}
            >
              {t('ライセンスと謝辞', 'Licenses and credits')}
            </button>
            <small>TimelineDeck · MIT License © 2026 htanaka1234</small>
            <small>{info.runtime.name} · React · Lucide · RE2JS · Unsplash</small>
          </>
        )}
      </div>
    </Modal>
  )
}
