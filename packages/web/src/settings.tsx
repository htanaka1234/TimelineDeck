import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { SettingsPage } from '@timelinedeck/core/panels'
import { WordSettings } from './word-settings'
import { allPosts } from '@timelinedeck/core/filters'
import { deckOptions, type Change, type DefaultSection } from '@timelinedeck/core/workspace'
import {
  UserRound,
  Globe,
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
  Check,
  Pencil,
} from 'lucide-react'
import {
  AccountOption,
  Badge,
  BrowserSelect,
  DisplayFields,
  FilterFields,
  ImageFields,
  IconButton,
  Modal,
  ProfileFields,
  Profiles,
  RefreshInterval,
  SnoozeTopics,
  Switch,
  useText,
} from './controls'
import {
  siteFonts,
  originalImages,
  tileDefaults,
  validDisplay,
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
import { WebAddonControls, useAddons } from './web-addons'
import type { DownloadAction, DownloadSettings } from '@timelinedeck/core/deck'

function Downloads() {
  const t = useText()
  const [settings, setSettings] = useState<DownloadSettings>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function update(action: DownloadAction) {
    setBusy(true)
    if (settings && (action === 'ask' || action === 'direct')) setSettings({ ...settings, ask: action === 'ask' })
    try {
      setSettings(await window.deck.downloads(action))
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
  return (
    <>
      <h3>{t('ダウンロード', 'Downloads')}</h3>
      <p className="hint">
        {t(
          'ブラウザタイルと、GoFullPage・Image Downloader で共通の保存先です。',
          'Browser tiles, GoFullPage and Image Downloader share this location.',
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
              'ダウンロード前に各ファイルの保存場所を確認する',
              'Ask where to save each file before downloading',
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
    </>
  )
}

function Addons({ profiles, openStore }: { profiles: Profile[]; openStore: (shift: boolean) => void }) {
  const t = useText()
  const [url, setUrl] = useState('')
  const [store, setStore] = useState('')
  const { items, error, busy, run } = useAddons()
  return (
    <>
      <p className="hint">
        {t(
          '展開済みの拡張機能をフォルダーに置くと、次回起動時に読み込みます。有効にした閲覧先にアクセスできるため、信頼できるものだけを追加してください。',
          'Unpacked extensions in this folder load on restart. Only install trusted extensions. They can access pages where you enable them.',
        )}
      </p>
      <button className="secondary" onClick={() => run({ action: 'folder' })}>
        <FolderOpen size={16} />
        {t('拡張機能フォルダー', 'Extensions folder')}
      </button>
      <h3>{t('Chrome ウェブストアから追加', 'Install from Chrome Web Store')}</h3>
      <button className="secondary" onClick={(event) => openStore(event.shiftKey)}>
        {t('Chromeウェブストアを開く', 'Open Chrome Web Store')}
      </button>
      <div className="row">
        <input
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
      <h3>{t('GitHub リリースから追加', 'Install a GitHub release')}</h3>
      <div className="row">
        <input placeholder="https://github.com/owner/repo" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="primary" disabled={!url || busy} onClick={() => run({ action: 'install', key: url })}>
          {t('追加', 'Add')}
        </button>
      </div>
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
              label={t('アンインストール', 'Uninstall')}
              onClick={() => run({ action: 'remove', key: i.key })}
            />
          </div>
          {i.error && <p className="error">{i.error}</p>}
          <small>{i.permissions}</small>
          {profiles.map((p) => (
            <div className="row" key={p.id}>
              <Switch
                label={p.name}
                checked={i.profiles[p.id] ?? i.defaultOn}
                change={(value) => run({ action: 'toggle', profile: p.id, value, key: i.key })}
              />
              {i.options && (
                <button
                  className="secondary"
                  onClick={() => run({ action: 'options', profile: p.id, key: i.key })}
                >
                  {t('設定', 'Options')}
                </button>
              )}
            </div>
          ))}
          <WebAddonControls item={i} busy={busy} run={run} settings />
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
                  '1日ごとに更新を確認し、要求権限が変わる場合のみ確認画面を表示します。',
                  'Check daily and ask before updating only when requested permissions change.',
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
  frontDeck?: string
  open: string[]
  navigate: (deck: string, separate?: boolean) => void
  change: (action: Change) => Promise<boolean>
  info: Info
  close: () => void
  login: () => void
  storage: () => void
  first: SettingsPage
  notify: (m: string) => void
}

function Decks({
  state,
  frontDeck,
  change,
  navigate,
  open,
  newDeckProfile,
}: Pick<SettingsProps, 'state' | 'change' | 'navigate' | 'open' | 'frontDeck'> &
  Pick<SettingsPage, 'newDeckProfile'>) {
  const [title, setTitle] = useState('')
  const [edit, setEdit] = useState('')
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
                  {confirm !== d.id && (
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
  return (
    <section className="saved-searches">
      <h3>{t('保存済み検索', 'Saved searches')}</h3>
      <small>
        {t(
          '検索条件の追加・変更・削除はその場で保存されます。',
          'Changes to saved searches are saved immediately.',
        )}
      </small>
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
        <button className="secondary">{current ? t('更新', 'Update') : t('追加', 'Add')}</button>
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
  const [width, setWidth] = useState<number>()
  const [interval, setIntervalSeconds] = useState<number>()
  const display = { ...defaults, width: width ?? defaults.width }
  const level = profile ? 'account' : 'default'
  const applyLabel = profile
    ? t('このアカウントの全タイルに適用', 'Apply to all tiles for this account')
    : t('全タイルに適用', 'Apply to all tiles')
  const titles = {
    display: t('表示', 'Display'),
    refreshSeconds: t('自動更新', 'Auto refresh'),
    images: t('添付画像', 'Attached images'),
    filter: t('国・地域と言語', 'Regions and languages'),
    snoozedTopics: t('スヌーズするトピックの既定値', 'Default snoozed topics'),
  }
  const dialog = useRef<HTMLDialogElement>(null)
  const [pending, setPending] = useState<{ action: Change; title: string; warning: string }>()
  useLayoutEffect(() => {
    if (pending) dialog.current?.showModal()
  }, [pending])

  function save(patch: Pick<Profile, DefaultSection>) {
    if (profile) return change({ type: 'profile', id: profile.id, patch })
    const { display, snoozedTopics, ...rest } = patch
    return change({
      type: 'preferences',
      patch: snoozedTopics
        ? { defaultSnoozedTopics: snoozedTopics }
        : { defaults: { ...defaults, ...display, ...rest } },
    })
  }

  function actions(section: DefaultSection, action?: Change, disabled = false) {
    const label = titles[section]
    const topics = section === 'snoozedTopics'
    const custom = profile?.[section] !== undefined
    const accountTitle = t('全アカウントの既定値に適用しますか？', 'Apply to all account defaults?')
    const target = profile && (profile.handle ? '@' + profile.handle : profile.name)
    const title = target
      ? t(target + ' の全タイルに適用しますか？', 'Apply to all tiles for ' + target + '?')
      : t('全タイルに適用しますか？', 'Apply to all tiles?')
    let warning = profile
      ? t(
          'このアカウントの全タイルで「' + label + '」の個別設定を上書きします。',
          'This will overwrite individual settings for “' + label + '” on this account’s tiles in every deck.',
        )
      : t(
          '「' + label + '」の既定値を全アカウントに適用し、全デッキのタイルの個別設定も上書きします。',
          'This will replace all account defaults and tile overrides for “' + label + '” in every deck.',
        )
    if (section === 'display')
      warning += profile
        ? t(
            '他のアカウントや Web タイルと共有する列の幅は変わりません。',
            ' Columns shared with other accounts or web tiles keep their width.',
          )
        : t('Web タイルは幅だけが変わります。', ' Only the width changes for web tiles.')
    if (section === 'refreshSeconds')
      warning += profile
        ? t('通知タイルは対象外です。', ' Notification tiles are excluded.')
        : t(
            '通知タイルは対象外です。Web タイルの自動更新間隔も変わります。',
            ' Notification tiles are excluded. Web tiles will also use this interval.',
          )
    return (
      <div className="line default-actions">
        {profile ? (
          <button
            type="button"
            className="link"
            disabled={!custom && !disabled}
            onClick={() => {
              if (section === 'display') setWidth(undefined)
              if (section === 'refreshSeconds') setIntervalSeconds(undefined)
              void save({ [section]: undefined })
            }}
          >
            {custom || disabled
              ? t('「タイルの既定値」に戻す', 'Use tile defaults')
              : t('「タイルの既定値」を使用中', 'Using tile defaults')}
          </button>
        ) : (
          <button
            type="button"
            className="secondary"
            disabled={disabled || !state.profiles.length}
            onClick={() =>
              setPending({
                action: { type: 'apply-account-defaults', section },
                title: accountTitle,
                warning: topics
                  ? t(
                      '全アカウントで、スヌーズするトピックの個別設定を上書きします。以後はグローバルの既定値に従います。',
                      'All accounts will use the global snoozed topics instead of their individual selections.',
                    )
                  : t(
                      '全アカウントの「' +
                        label +
                        '」の既定値を上書きします。個別設定のあるタイルはそのままです。既定値に従うタイルには変更が反映されます。',
                      'All accounts will follow the global defaults for “' +
                        label +
                        '”. Tiles that inherit these settings will update. Individual tile overrides will be kept.',
                    ),
              })
            }
          >
            {t('全アカウントの既定値に適用', 'Apply to all account defaults')}
          </button>
        )}
        {action && (
          <button
            type="button"
            className="secondary"
            disabled={disabled}
            onClick={() => setPending({ action, title, warning })}
          >
            {applyLabel}
          </button>
        )}
      </div>
    )
  }

  return (
    <>
      <dialog
        className="confirm-defaults"
        ref={dialog}
        aria-labelledby="overwrite-title"
        aria-describedby="overwrite-warning"
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation()
        }}
        onClose={() => setPending(undefined)}
      >
        <h3 id="overwrite-title">{pending?.title}</h3>
        <p id="overwrite-warning">{pending?.warning}</p>
        <footer>
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            {t('キャンセル', 'Cancel')}
          </button>
          <button
            type="button"
            className="danger"
            onClick={async () => {
              dialog.current?.close()
              if (pending && (await change(pending.action))) notify(t('既定値を適用しました', 'Defaults applied'))
            }}
          >
            {t('上書きする', 'Overwrite')}
          </button>
        </footer>
      </dialog>

      <p className="hint">
        {profile
          ? t(
              'このアカウントのタイルの既定値は、変更するとすぐに保存されます。',
              'Changes to this account’s tile defaults are saved immediately.',
            )
          : t(
              '既定値は変更するとすぐに保存されます。全タイルに適用すると、全アカウントの既定値も上書きします。',
              'Changes are saved immediately. Applying to all tiles also replaces all account defaults.',
            )}
      </p>
      <section aria-label={titles.display}>
        <h3>{titles.display}</h3>
        <DisplayFields
          defaults
          value={display}
          set={(next) => {
            const valid = validDisplay(next)
            if (next.width !== display.width) {
              setWidth(valid ? undefined : next.width)
              if (!valid) return
            }
            const { sidebar, composer, header } = next
            void save({ display: { width: valid ? next.width : defaults.width, sidebar, composer, header } })
          }}
        />
        {width !== undefined && (
          <small className="error">
            {t('幅は自動または 300〜1600 px で指定してください。', 'Use auto or 300–1600 px for width.')}
          </small>
        )}
        <small className="hint">
          {t(
            '新しいタイルに適用します。既存のタイルの表示を変更するには「' + applyLabel + '」を押します。',
            'Used for new tiles. Choose “' + applyLabel + '” to update existing ones.',
          )}
        </small>
        {actions('display', { type: 'apply-display', profile: profile?.id }, width !== undefined)}
      </section>
      <section aria-label={titles.refreshSeconds}>
        <h3>{titles.refreshSeconds}</h3>
        <RefreshInterval
          defaults
          value={interval ?? defaults.refreshSeconds}
          change={(refreshSeconds) => {
            if (validDisplay({ ...defaults, refreshSeconds })) {
              setIntervalSeconds(undefined)
              void save({ refreshSeconds })
            } else setIntervalSeconds(refreshSeconds)
          }}
        />
        {interval !== undefined && (
          <small className="error">
            {t('間隔は 0 または 5〜86400 秒で指定してください。', 'Use 0 or 5–86400 seconds for the interval.')}
          </small>
        )}
        {actions('refreshSeconds', { type: 'apply-refresh', profile: profile?.id }, interval !== undefined)}
      </section>
      <ImageFields level={level} value={defaults.images} set={(images) => save({ images })}>
        {actions('images', {
          type: 'apply-images',
          images: defaults.images ?? originalImages,
          profile: profile?.id,
          inherit: !profile?.images,
        })}
      </ImageFields>
      <FilterFields level={level} value={defaults.filter} set={(filter) => save({ filter })}>
        {actions('filter', {
          type: 'apply-filters',
          filter: defaults.filter ?? allPosts,
          profile: profile?.id,
          inherit: !profile?.filter,
        })}
      </FilterFields>
      <section aria-label={titles.snoozedTopics}>
        <h3>{titles.snoozedTopics}</h3>
        <SnoozeTopics
          value={profile?.snoozedTopics ?? state.prefs.defaultSnoozedTopics}
          set={(snoozedTopics) => save({ snoozedTopics })}
        />
        {actions('snoozedTopics')}
      </section>
    </>
  )
}

export function Settings({
  state,
  frontDeck,
  open,
  navigate,
  change,
  info,
  close,
  login,
  storage,
  first,
  notify,
}: SettingsProps) {
  const t = useText()
  const [target, setPage] = useState(first)
  const { page, newDeckProfile } = target
  const [edit, setEdit] = useState(first.edit)
  const [deleting, setDeleting] = useState(false)
  const refreshHeading = useRef<HTMLHeadingElement>(null)
  const [idleMinutes, setIdleMinutes] = useState(String(state.prefs.idleMinutes))
  const [reserve, setReserve] = useState<string>()
  const [update, setUpdate] = useState('')
  const p = state.prefs
  const [families, setFamilies] = useState<string[]>()
  const kind = p.siteFont
  const chosen = kind && p.siteFontFamilies?.[kind]
  useEffect(() => {
    if (page !== 1 || !kind || families) return
    const local = window as Window & { queryLocalFonts?: () => Promise<{ family: string }[]> }
    if (!local.queryLocalFonts) return setFamilies([])
    local.queryLocalFonts().then(
      (fonts) => setFamilies([...new Set(fonts.map((font) => font.family))].sort((a, b) => a.localeCompare(b))),
      () => setFamilies([]),
    )
  }, [page, kind, families])
  const pref = (patch: Partial<Preferences>) => change({ type: 'preferences', patch })
  const tabs = [
    [0, Globe, t('全般', 'General')],
    [1, PanelsTopLeft, t('表示', 'Appearance')],
    [7, Columns2, t('タイルの既定値', 'Tile defaults')],
    [2, UserRound, t('アカウント', 'Accounts')],
    [3, Layers, t('デッキの管理', 'Manage decks')],
    [4, Puzzle, t('拡張機能', 'Extensions')],
    [5, Database, t('データ管理', 'Data')],
    [6, InfoIcon, t('バージョン情報', 'About')],
  ] as const
  useEffect(
    () =>
      window.deck.onSignal((e) => {
        if (e.type === 'updates') setUpdate(e.value!)
      }),
    [],
  )
  async function tool(k: string, shift = false) {
    try {
      if (k === 'portable') setUpdate('downloading')
      if (k === 'updates') setUpdate('checking')
      const result = await window.deck.tools(k, shift)
      if (k === 'chrome-store') return close()
      if (result === 'saved') notify(t('設定を保存しました', 'Settings exported'))
      else if (result === 'copied') notify(t('環境情報をコピーしました', 'System details copied'))
      else if (result && (k === 'updates' || k === 'portable')) setUpdate(result)
      else if (result) notify(result)
    } catch {
      notify(t('操作に失敗しました', 'Operation failed'))
    }
  }
  useEffect(() => {
    setPage(first)
    setEdit((draft) => (draft?.id === first.edit?.id ? draft : first.edit))
    setDeleting(false)
  }, [first])
  useLayoutEffect(() => {
    if (target.section !== 'refresh') return
    refreshHeading.current?.focus({ preventScroll: true })
    refreshHeading.current?.scrollIntoView({ block: 'start' })
  }, [target])
  return (
    <Modal title={t('設定', 'Settings')} close={close} className="settings">
      <nav>
        {tabs.map(([id, Icon, title]) => (
          <button
            key={id}
            className={page === id ? 'on' : ''}
            onClick={() => {
              setPage({ page: id })
              setEdit(undefined)
              setDeleting(false)
            }}
          >
            <Icon size={17} />
            {title}
          </button>
        ))}
      </nav>
      <div className="settings-body" key={page + '/' + (edit?.id ?? '') + '/' + deleting}>
        <h2>{tabs.find(([id]) => id === page)?.[2]}</h2>
        {page === 0 && (
          <>
            <Switch
              label={t('常に手前に表示', 'Always on top')}
              detail={t('すべてのデッキに適用します', 'Applies to every deck')}
              checked={deckOptions(p).alwaysOnTop}
              change={(alwaysOnTop) => change({ type: 'window', patch: { alwaysOnTop } })}
            />
            <Switch
              label={t('タイムラインのスクロールでアクティブにする', 'Activate on timeline scroll')}
              detail={t(
                'ホイールで縦にスクロールすると、デッキをアクティブにしてそのタイルを選択します。',
                'Scrolling vertically with the mouse wheel activates the deck and selects the tile under the pointer.',
              )}
              checked={p.activateOnScroll}
              change={(activateOnScroll) => pref({ activateOnScroll })}
            />
            <h3 ref={refreshHeading} tabIndex={-1}>
              {t('タイムラインの自動更新', 'Timeline auto refresh')}
            </h3>
            <label className="line">
              <span>
                {t(
                  '無操作で自動更新を一時停止するまでの時間（分）',
                  'Pause automatic refresh after inactivity (minutes)',
                )}
                <small>
                  {t(
                    '0 分で無効。PC でマウスやキーボードを操作すると再開します。',
                    'Set to 0 to disable. Move the mouse or press a key anywhere on this PC to resume.',
                  )}
                </small>
              </span>
              <input
                id="idle-minutes"
                type="number"
                min={0}
                step={1}
                value={idleMinutes}
                onChange={(e) => {
                  const { value, valueAsNumber, validity } = e.currentTarget
                  setIdleMinutes(value)
                  if (validity.valid && Number.isSafeInteger(valueAsNumber)) pref({ idleMinutes: valueAsNumber })
                }}
                onBlur={() => setIdleMinutes(String(p.idleMinutes))}
              />
            </label>
            <label className="line">
              <span>
                {t('レート制限で残す割合（%）', 'Rate limit reserve (%)')}
                <small>
                  {t(
                    'X の上限のうち手動操作用に残す割合です。0% で全枠を使い、100% で自動更新を停止します。',
                    'Keep this share of each X limit for manual use. 0% reserves nothing. 100% pauses automatic refresh.',
                  )}
                </small>
              </span>
              <input
                id="rate-reserve"
                type="number"
                min={0}
                max={100}
                step={1}
                value={reserve ?? p.rateReservePercent}
                onChange={(e) => {
                  const { value, valueAsNumber, validity } = e.currentTarget
                  setReserve(value)
                  if (validity.valid && Number.isInteger(valueAsNumber))
                    pref({ rateReservePercent: valueAsNumber })
                }}
                onBlur={() => setReserve(undefined)}
              />
            </label>
            <h3>{t('投稿', 'Posting')}</h3>
            <Switch
              label={t('投稿画面を事前に読み込む', 'Preload composer')}
              checked={p.warm}
              change={(warm) => pref({ warm })}
            />
            <Switch
              label={t(
                '投稿後はデッキのメインアカウントに戻す',
                'Return to the deck’s primary account after posting',
              )}
              checked={p.reset}
              change={(reset) => pref({ reset })}
            />
            <h3>{t('外部ブラウザー', 'External browser')}</h3>
            <label className="line">
              {t('優先するブラウザ', 'Preferred browser')}
              <select
                value={p.preferredBrowser ?? 'default'}
                onChange={(e) => pref({ preferredBrowser: e.target.value === 'web' ? 'web' : 'default' })}
              >
                <option value="default">{t('既定のブラウザ', 'Default browser')}</option>
                <option value="web">{t('Webブラウジングタイル', 'Web browsing tile')}</option>
              </select>
            </label>
            <BrowserSelect value={p.edge} change={(edge) => pref({ edge })} />
            <p className="hint">
              {t(
                '外部で開くと、ブラウザー側のログインアカウントが使われます。',
                'External pages use the account signed in to your browser.',
              )}
            </p>
            <Downloads />
          </>
        )}
        {page === 1 && (
          <>
            <label className="line">
              {t('テーマ', 'Theme')}
              <select value={p.theme} onChange={(e) => pref({ theme: e.target.value as Theme })}>
                <option value="dark">{t('ダーク', 'Dark')}</option>
                <option value="light">{t('ライト', 'Light')}</option>
                <option value="system">{t('システム', 'System')}</option>
              </select>
            </label>
            <label className="line">
              {t('言語', 'Language')}
              <select value={p.language} onChange={(e) => pref({ language: e.target.value as Language })}>
                <option value="ja">日本語</option>
                <option value="en">English</option>
                <option value="system">{t('システム', 'System')}</option>
              </select>
            </label>
            <div className="line font-setting">
              <label htmlFor="page-zoom">
                {t('ページ倍率', 'Page zoom')}
                <small>{t('タイルと検索結果の X 画面全体', 'Entire X page in tiles and search results')}</small>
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
                  {t('標準に戻す', 'Reset zoom')}
                </button>
              </div>
            </div>
            <div className="line font-setting">
              <label htmlFor="post-size">
                {t('文字の大きさ', 'Text size')}
                <small>{t('タイル名とポスト本文', 'Tile titles and post text')}</small>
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
                  {t('リセット', 'Reset')}
                </button>
              </div>
            </div>
            <div className="line">
              <label htmlFor="site-font">
                {t('フォント', 'Font')}
                <small>{t('タイルと検索結果の X 画面のみ', 'X pages in tiles and search results only')}</small>
              </label>
              <select
                id="site-font"
                value={p.siteFont ?? ''}
                onChange={(e) => pref({ siteFont: (e.target.value || undefined) as Preferences['siteFont'] })}
              >
                <option value="">{t('サイトの標準', 'Site default')}</option>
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
              label={t('ポスト本文を広く表示', 'Widen post text')}
              detail={t(
                '本文・添付・操作ボタンと通知をアイコンの下まで広げ、自動調整の最小幅を 48 px 縮めます。ツリーでは最後のポストを全幅にし、それ以外の字下げを半分にします。',
                'Extend text, attachments, actions and notifications below the icon and reduce the minimum auto width by 48 px. In threads, use the full width for the last post and halve the indent for earlier posts.',
              )}
              checked={p.widePostText}
              change={(widePostText) => pref({ widePostText })}
            />
            <Switch
              label={t('タイムラインと返信欄の広告を非表示', 'Hide ads in timelines and replies')}
              detail={t(
                'X の広告表示を識別できたポストを隠します。X の画面構成や表示言語によっては残ることがあります。',
                'Hide posts that X labels as ads. Some ads may remain depending on X’s layout and language.',
              )}
              checked={p.hideAds}
              change={(hideAds) => pref({ hideAds })}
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
                label={t('拡大時の保存ボタン（画像、動画、フレーム）', 'Save buttons in the media viewer')}
                checked={p.download}
                change={(download) => pref({ download })}
              />
            )}
            <Switch
              label={t('投稿時刻の横の検索ボタン（直前のポストとリポスト）', 'Earlier posts and reposts button')}
              checked={p.prior}
              change={(prior) => pref({ prior })}
            />
            {(['blockedWords', 'allowedWords'] as const).map((list) => (
              <WordSettings
                key={list}
                list={list}
                request={target.addWord === list ? target : undefined}
                state={state}
                change={change}
                notify={notify}
              />
            ))}
          </>
        )}
        {page === 7 && <TileDefaults state={state} change={change} notify={notify} />}
        {page === 2 &&
          (edit ? (
            <>
              {deleting ? (
                <>
                  <h3>
                    {edit.name}
                    {t(' を削除しますか？', ' — Remove account?')}
                  </h3>
                  <p>
                    {t(
                      'このアカウントのログイン情報、タイル、保存済み検索をすべて削除します。',
                      'Removes local sign-in data, saved searches and all tiles for this account.',
                    )}
                  </p>
                  <div className="row">
                    <button className="secondary" onClick={() => setDeleting(false)}>
                      {t('キャンセル', 'Cancel')}
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        void change({ type: 'remove-profile', id: edit.id })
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
                  <ProfileFields value={edit} set={setEdit} />
                  <h2>{t('タイルの既定値', 'Tile defaults')}</h2>
                  <TileDefaults
                    state={state}
                    change={change}
                    notify={notify}
                    profile={state.profiles.find((p) => p.id === edit.id) ?? edit}
                  />
                  <SavedSearches key={edit.id} state={state} profile={edit.id} change={change} />
                  <button className="link danger-text remove-account" onClick={() => setDeleting(true)}>
                    {t('アカウントを削除', 'Remove account')}
                  </button>
                </>
              )}
            </>
          ) : (
            <>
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
                  <IconButton label={t('編集', 'Edit')} icon={Pencil} onClick={() => setEdit(profile)} />
                </div>
              ))}
              <button className="secondary wide" onClick={login}>
                <Plus size={16} />
                {t('X アカウントを追加', 'Add X account')}
              </button>
              <p className="hint">
                {t(
                  'アカウントごとにログイン状態を個別に保存します。',
                  'Each account has a separate browser session.',
                )}
              </p>
              {!state.profiles.length && <SavedSearches state={state} profile={demo.id} change={change} />}
            </>
          ))}
        {page === 3 && (
          <Decks
            key={newDeckProfile}
            newDeckProfile={newDeckProfile}
            frontDeck={frontDeck}
            state={state}
            change={change}
            navigate={navigate}
            open={open}
          />
        )}
        {page === 4 && <Addons profiles={state.profiles} openStore={(shift) => tool('chrome-store', shift)} />}
        {page === 5 && (
          <>
            <h3>{t('設定ファイル', 'Settings')}</h3>
            <p className="hint path">{info.settingsFile}</p>
            <div className="row">
              <button className="secondary" onClick={() => tool('folder')}>
                <FolderOpen size={16} />
                {t('フォルダーを開く', 'Open folder')}
              </button>
              <button className="secondary" onClick={() => tool('export')}>
                {t('エクスポート', 'Export')}
              </button>
              <button className="secondary" onClick={storage}>
                {t('保存先と設定の復元', 'Storage and restore')}
              </button>
            </div>
          </>
        )}
        {page === 6 && (
          <>
            <div className="row about">
              <img src="mark-64.png" alt="" width={48} />
              <div>
                <strong>TimelineDeck {info.version}</strong>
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
                '正規表現で指定する禁止・許可ワードと、投稿者の国・地域、ポストの言語を組み合わせて、タイルごとに表示を絞り込めます。Xのレート制限に合わせて更新間隔を自動調整し、手動操作用に残す割合も指定できます。',
                'Filter each tile by author region, post language, and regular expressions that hide or allow posts. TimelineDeck adjusts refresh intervals to match X’s rate limits. You can reserve a percentage of each limit for manual use.',
              )}
            </p>
            <p className="hint">
              {t(
                '本アプリはX Corp.が提供・公認する製品ではありません。',
                'X Corp. does not provide or endorse this app.',
              )}
            </p>
            {info.feed ? (
              <button
                className="secondary"
                disabled={['checking', 'downloading'].includes(update)}
                onClick={() =>
                  tool(update.startsWith('zip ') ? 'portable' : update === 'ready' ? 'restart' : 'updates')
                }
              >
                {update.startsWith('zip ')
                  ? t('更新して再起動 ', 'Update and restart ') + update.slice(4)
                  : update === 'downloading'
                    ? t('ダウンロード中…', 'Downloading…')
                    : update === 'ready'
                      ? t('更新して再起動', 'Update and restart')
                      : update === 'current'
                        ? t('最新版です', 'Up to date')
                        : update === 'failed'
                          ? t('再試行', 'Retry')
                          : update === 'checking'
                            ? t('確認中…', 'Checking…')
                            : t('更新を確認', 'Check updates')}
              </button>
            ) : (
              <small>
                {t('ローカルビルド • 自動更新の配布先は未設定です。', 'Local build • no update feed configured.')}
              </small>
            )}
            {info.packageManager && (
              <button className="secondary" onClick={() => tool('package-update')}>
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
              <button className="link" onClick={(event) => tool('feedback', event.shiftKey)}>
                {info.repository
                  ? t('フィードバックを書く', 'Report an issue')
                  : t('不具合報告用に環境情報をコピー', 'Copy system info for feedback')}
              </button>
            </div>
            <button className="link" onClick={() => tool('notices')}>
              {t('ライセンスと謝辞', 'Licenses and credits')}
            </button>
            <small>TimelineDeck · MIT License © 2026 htanaka1234</small>
            <small>{info.runtime.name} · React · Lucide · RE2JS · Unsplash</small>
          </>
        )}
      </div>
      {page === 2 && edit && !deleting && (
        <footer className="account-actions">
          <Badge profile={edit} />
          <span className="grow">@{edit.handle}</span>
          <button
            className="primary"
            disabled={!edit.name.trim()}
            onClick={async () => {
              const { name, badge, color, edge } = edit
              if (
                await change({
                  type: 'profile',
                  id: edit.id,
                  patch: { name, badge, color, edge },
                })
              )
                setEdit(undefined)
            }}
          >
            <Check size={16} />
            {t('保存', 'Save')}
          </button>
        </footer>
      )}
    </Modal>
  )
}
