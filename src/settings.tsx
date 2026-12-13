import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import {
  UserRound,
  Globe,
  PanelsTopLeft,
  Puzzle,
  Database,
  Info as InfoIcon,
  Plus,
  Trash2,
  FolderOpen,
  Check,
  Pencil,
} from 'lucide-react'
import { Badge, DisplayFields, IconButton, Modal, ProfileFields, Switch, useText } from './controls'
import {
  validDisplay,
  snoozeTopics,
  type Topic,
  removeProfile,
  type Addon,
  type AddonCommand,
  type State,
  type Info,
  type Profile,
  type Preferences,
  type Language,
  type Theme,
} from './model'

function Addons({ profiles }: { profiles: Profile[] }) {
  const t = useText()
  const [items, setItems] = useState<Addon[]>([])
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(cmd: AddonCommand) {
    setBusy(true)
    setError('')
    try {
      setItems(await window.deck.extensions(cmd))
    } catch (e) {
      setError(String(e).split('Error: ').pop() || String(e))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void run({ action: 'list' })
  }, [])
  return (
    <>
      <p className="hint">
        {t(
          '展開済みの拡張機能をフォルダーに置くと、次回起動時に読み込みます。X の内容にアクセスできるため、信頼できるものだけを追加してください。',
          'Unpacked extensions in this folder load on restart. Only install trusted extensions. They can access X pages.',
        )}
      </p>
      <button className="secondary" onClick={() => run({ action: 'folder' })}>
        <FolderOpen size={16} />
        {t('拡張機能フォルダー', 'Extensions folder')}
      </button>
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
          <Switch
            label={t('新しいアカウントで有効', 'Enable for new accounts')}
            checked={i.defaultOn}
            change={(value) => run({ action: 'default', value, key: i.key })}
          />
          <div className="row">
            {i.homepage && (
              <button className="link" onClick={() => window.deck.link(i.homepage!)}>
                {t('ホームページ', 'Homepage')}
              </button>
            )}
            {i.store && (
              <button className="link" onClick={() => window.deck.link(i.store!)}>
                Chrome Web Store
              </button>
            )}
            {i.repo && (
              <>
                <button className="link" onClick={() => window.deck.link('https://github.com/' + i.repo)}>
                  {i.repo}
                </button>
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
              </>
            )}
          </div>
        </section>
      ))}
    </>
  )
}
export function Settings({
  state,
  setState,
  info,
  close,
  login,
  storage,
  first,
  notify,
}: {
  state: State
  setState: Dispatch<SetStateAction<State>>
  info: Info
  close: () => void
  login: () => void
  storage: () => void
  first: number
  notify: (m: string) => void
}) {
  const t = useText()
  const [page, setPage] = useState(first)
  const [edit, setEdit] = useState<Profile>()
  const [deleting, setDeleting] = useState(false)
  const [display, setDisplay] = useState(state.prefs.defaults)
  const [interval, setInterval] = useState(String(state.prefs.interval))
  const [idleMinutes, setIdleMinutes] = useState(String(state.prefs.idleMinutes))
  const [update, setUpdate] = useState('')
  const [snoozeAccount, setSnoozeAccount] = useState(state.primary)
  const selected = state.profiles.find((profile) => profile.id === snoozeAccount) ?? state.profiles[0]
  const p = state.prefs
  const pref = (patch: Partial<Preferences>) => setState((s) => ({ ...s, prefs: { ...s.prefs, ...patch } }))
  const tabs = [
    [Globe, t('全般', 'General')],
    [PanelsTopLeft, t('表示', 'Appearance')],
    [UserRound, t('アカウント', 'Accounts')],
    [Puzzle, t('拡張機能', 'Extensions')],
    [Database, t('データ管理', 'Data')],
    [InfoIcon, t('バージョン情報', 'About')],
  ] as const
  useEffect(
    () =>
      window.deck.onSignal((e) => {
        if (e.type === 'updates') setUpdate(e.value!)
      }),
    [],
  )
  async function tool(k: string) {
    try {
      if (k === 'portable') setUpdate('downloading')
      if (k === 'updates') setUpdate('checking')
      const result = await window.deck.tools(k)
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
    setEdit(undefined)
    setDeleting(false)
  }, [first])
  return (
    <Modal title={t('設定', 'Settings')} close={close} className="settings">
      <nav>
        {tabs.map(([Icon, title], i) => (
          <button
            key={i}
            className={page === i ? 'on' : ''}
            onClick={() => {
              setPage(i)
              setEdit(undefined)
              setDeleting(false)
            }}
          >
            <Icon size={17} />
            {title}
          </button>
        ))}
      </nav>
      <div className="settings-body">
        <h2>{tabs[page][1]}</h2>
        {page === 0 && (
          <>
            <Switch
              label={t('常に手前に表示', 'Always on top')}
              detail={t('タイムラインをほかのアプリの手前に表示します。', 'Keep the timeline above other apps.')}
              checked={p.alwaysOnTop}
              change={(alwaysOnTop) => pref({ alwaysOnTop })}
            />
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
            <h3>{t('ホーム', 'Home')}</h3>
            <Switch
              label={t('ホームの新着を自動で表示', 'Load new home posts automatically')}
              checked={p.auto}
              change={(auto) => pref({ auto })}
              detail={t(
                '先頭でのみ動作します。入力中や検索中は停止します。',
                'Only at the top. Pauses while typing or searching.',
              )}
            />
            <label className="line">
              {t('更新間隔（秒）', 'Interval (seconds)')}
              <input
                type="number"
                id="home-interval"
                min={5}
                max={3600}
                disabled={!p.auto}
                value={interval}
                onChange={(e) => {
                  setInterval(e.target.value)
                  if (e.target.value && e.target.validity.valid) pref({ interval: +e.target.value })
                }}
                onBlur={() => setInterval(String(p.interval))}
              />
            </label>
            <details className="snooze">
              <summary>{t('スヌーズするトピック', 'Snoozed topics')}</summary>
              {selected ? (
                <>
                  <p className="hint">
                    {t(
                      'ホームの「おすすめ」で、選択したトピックのスヌーズが切れるたびに再設定します。Xのアカウント全体に反映されます。チェックを外すと次回から再設定しません。',
                      'When a snooze expires, renew it on the Home For you tab. This affects your entire X account. Uncheck to stop future renewals.',
                    )}
                  </p>
                  <label className="line">
                    {t('アカウント', 'Account')}
                    <select value={selected.id} onChange={(e) => setSnoozeAccount(e.target.value)}>
                      {state.profiles.map((profile) => (
                        <option value={profile.id} key={profile.id}>
                          {profile.name}
                          {profile.handle && profile.name !== '@' + profile.handle && ' @' + profile.handle}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="topics">
                    {(Object.keys(snoozeTopics) as Topic[]).map((id) => (
                      <label key={id}>
                        <input
                          type="checkbox"
                          checked={selected.snoozedTopics?.includes(id) ?? false}
                          onChange={(e) => {
                            const checked = e.target.checked
                            setState((s) => ({
                              ...s,
                              profiles: s.profiles.map((profile) => {
                                if (profile.id !== selected.id) return profile
                                const topics = new Set(profile.snoozedTopics)
                                if (checked) topics.add(id)
                                else topics.delete(id)
                                return { ...profile, snoozedTopics: [...topics] }
                              }),
                            }))
                          }}
                        />
                        {t(snoozeTopics[id][0], snoozeTopics[id][1])}
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <p className="hint">{t('X にログインすると設定できます。', 'Sign in to X to choose topics.')}</p>
              )}
            </details>
            <h3>{t('投稿', 'Posting')}</h3>
            <Switch
              label={t('投稿画面を事前に読み込む', 'Preload composer')}
              checked={p.warm}
              change={(warm) => pref({ warm })}
            />
            <Switch
              label={t('投稿後はメインアカウントに戻す', 'Return to primary after posting')}
              checked={p.reset}
              change={(reset) => pref({ reset })}
            />
            <h3>{t('外部ブラウザー', 'External browser')}</h3>
            <Switch
              label={t('新規投稿をブラウザーで開く', 'Open composer externally')}
              checked={p.outsideCompose}
              change={(outsideCompose) => pref({ outsideCompose })}
            />
            <Switch
              label={t('投稿時刻のリンクをブラウザーで開く', 'Open timestamps externally')}
              checked={p.outsideTime}
              change={(outsideTime) => pref({ outsideTime })}
            />
            <label className="line">
              {t('ブラウザー', 'Browser')}
              <select value={p.edge} onChange={(e) => pref({ edge: e.target.value })}>
                <option value="">{t('システム既定', 'System default')}</option>
                {info.edge.map((k) => (
                  <option key={k} value={k}>
                    Edge · {k}
                  </option>
                ))}
              </select>
            </label>
            <p className="hint">
              {t(
                '外部で開くと、ブラウザー側のログインアカウントが使われます。',
                'External pages use the account signed in to your browser.',
              )}
            </p>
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
              <label htmlFor="post-size">
                {t('文字の大きさ', 'Text size')}
                <small>{t('カラム名とポスト本文', 'Column titles and post text')}</small>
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
            <Switch
              label={t('操作バーを常に表示', 'Always show toolbar')}
              detail={t(
                'オフのときは画面上端にポインターを移動するか F10 で表示',
                'When off, move to the top edge or press F10 to reveal it',
              )}
              checked={!!p.pinToolbar}
              change={(pinToolbar) => pref({ pinToolbar })}
            />
            <h3>{t('ポスト', 'Posts')}</h3>
            <Switch
              label={t('ポスト本文を広く表示', 'Widen post text')}
              detail={t(
                '本文・添付・操作ボタンと通知をアイコンの下まで広げ、自動調整の最小幅を 48 px 縮めます。ツリーは元の配置を保ちます。',
                'Extend text, attachments, actions and notifications below the icon and reduce the minimum auto width by 48 px. Keep threads in their original layout.',
              )}
              checked={p.widePostText}
              change={(widePostText) => pref({ widePostText })}
            />
            <Switch
              visibility
              label={t('画像と動画の拡大', 'Enlarge photos and videos')}
              detail={t(
                '拡大ボタンを表示し、X で画像や全画面動画を開くとカラムを広げます。',
                'Show the enlarge button and expand the column for photos and fullscreen video on X.',
              )}
              checked={p.mediaViewer}
              change={(mediaViewer) => pref({ mediaViewer, download: mediaViewer && p.download })}
            />
            {p.mediaViewer && (
              <Switch
                visibility
                label={t('拡大時の保存ボタン（画像、動画、フレーム）', 'Save buttons in the media viewer')}
                checked={p.download}
                change={(download) => pref({ download })}
              />
            )}
            <Switch
              visibility
              label={t('投稿時刻の横の検索ボタン（直前のポストとリポスト）', 'Earlier posts and reposts button')}
              checked={p.prior}
              change={(prior) => pref({ prior })}
            />
            <h3>{t('新しいカラムの既定値', 'New column defaults')}</h3>
            <DisplayFields
              defaults
              value={display}
              set={(d) => {
                setDisplay(d)
                if (validDisplay(d)) pref({ defaults: d })
              }}
            />
            {!validDisplay(display) && (
              <small className="error">
                {t(
                  '幅は自動または 300〜1600、間隔は 0〜1440 で指定してください。',
                  'Width must be auto or 300–1600 and interval 0–1440.',
                )}
              </small>
            )}
          </>
        )}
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
                      'ログイン情報と、このアカウントのカラムをすべて削除します。',
                      'Removes local sign-in data and all columns for this account.',
                    )}
                  </p>
                  <div className="row">
                    <button className="secondary" onClick={() => setDeleting(false)}>
                      {t('キャンセル', 'Cancel')}
                    </button>
                    <button
                      className="danger"
                      onClick={() => {
                        setState((s) => removeProfile(s, edit.id))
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
                  <div className="line">
                    <button className="link danger-text" onClick={() => setDeleting(true)}>
                      {t('アカウントを削除', 'Remove account')}
                    </button>
                    <button
                      className="primary"
                      disabled={!edit.name.trim()}
                      onClick={() => {
                        setState((s) => ({ ...s, profiles: s.profiles.map((p) => (p.id === edit.id ? edit : p)) }))
                        setEdit(undefined)
                      }}
                    >
                      {t('保存', 'Save')}
                    </button>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              {state.profiles.map((profile) => (
                <div className="line" key={profile.id}>
                  <Badge profile={profile} />
                  <b className="grow">
                    {profile.name}
                    <small>@{profile.handle}</small>
                  </b>
                  <button
                    className={'chip ' + (state.primary === profile.id ? 'on' : '')}
                    onClick={() => setState((s) => ({ ...s, primary: profile.id, last: profile.id }))}
                  >
                    {state.primary === profile.id && <Check size={14} />}
                    {t('メイン', 'Primary')}
                  </button>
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
            </>
          ))}
        {page === 3 && <Addons profiles={state.profiles} />}
        {page === 4 && (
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
            <h3>{t('保存済み検索', 'Saved searches')}</h3>
            {!state.searches.length && (
              <p className="hint">
                {t('検索をカラムに追加すると、ここに保存されます。', 'Add a search column to save a query.')}
              </p>
            )}
            {state.searches.map((u) => (
              <div className="line" key={u}>
                {new URL(u).searchParams.get('q')}
                <IconButton
                  label={t('削除', 'Delete')}
                  icon={Trash2}
                  onClick={() => setState((s) => ({ ...s, searches: s.searches.filter((v) => v !== u) }))}
                />
              </div>
            ))}
          </>
        )}
        {page === 5 && (
          <>
            <div className="row about">
              <img src="mark-64.png" alt="" width={48} />
              <div>
                <strong>TimelineDeck {info.version}</strong>
                <small>
                  Electron {info.electron} · {info.arch}
                </small>
              </div>
            </div>
            <p>
              {t(
                'X公式Webサイトをマルチカラムで閲覧・管理するためのデスクトップアプリ',
                'A desktop app for browsing and managing the official X website in multiple columns.',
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
            {info.winget && (
              <button className="secondary" onClick={() => tool('winget')}>
                {t('WinGet で更新', 'Upgrade via WinGet')}
              </button>
            )}
            {info.repository && (
              <button
                className="link"
                onClick={() => window.deck.link('https://github.com/' + info.repository + '/releases')}
              >
                {t('リリースページを開く', 'Open releases')}
              </button>
            )}
            <div className="line">
              <button className="link" onClick={() => tool('feedback')}>
                {info.repository
                  ? t('フィードバックを書く', 'Report an issue')
                  : t('不具合報告用に環境情報をコピー', 'Copy system info for feedback')}
              </button>
            </div>
            <button className="link" onClick={() => tool('notices')}>
              {t('ライセンスと謝辞', 'Licenses and credits')}
            </button>
            <small>Electron · React · Lucide · Unsplash</small>
          </>
        )}
      </div>
    </Modal>
  )
}
