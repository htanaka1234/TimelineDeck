import { useContext, useEffect, useState } from 'react'
import { webExtensionProfile, type Addon, type AddonCommand } from '@timelinedeck/core/model'
import { Switch, UiContext, useText } from './controls'

const addonErrorTable: readonly [RegExp, string, string][] = [
  [/Extension already installed|Already installed/i, 'この拡張機能はすでに追加されています。', 'This extension is already installed.'],
  [/Select a folder containing manifest\.json|Missing manifest\.json|^manifest\.json$/i, 'このフォルダーには拡張機能（manifest.json）が入っていません。', 'This folder does not contain a valid extension (manifest.json).'],
  [/A valid Manifest V3 extension is required/i, 'Manifest V3 の拡張機能が必要です。manifest.json の形式とバージョン番号を確認してください。', 'Air requires a valid Manifest V3 extension. Check the manifest format and version number.'],
  [/Extension too large/i, '拡張機能のサイズが大きすぎるため追加できません。', 'This extension is too large to install.'],
  [/Chrome Web Store \/ GitHub URL/i, 'Chrome ウェブストアの拡張機能ページか GitHub リポジトリの URL を入力してください。', 'Enter a Chrome Web Store extension URL or a GitHub repository URL.'],
  [/Invalid Chrome Web Store ID/i, 'Chrome ウェブストアの正しい拡張機能ページ URL を入力してください。', 'Enter a valid Chrome Web Store extension page URL.'],
  [/No ZIP or CRX release assets/i, 'GitHub の最新リリースに ZIP または CRX ファイルがありません。', 'The latest GitHub release has no ZIP or CRX file.'],
  [/Choose a release file with a manual update/i, '自動更新できませんでした。「更新」ボタンからファイルを選んで更新してください。', 'Could not update automatically. Use manual update to pick the release file.'],
  [/Extension identity changed|Invalid CRX3 signature|Too many CRX3 proofs|Expected CRX|Unsupported CRX version/i, '配布元の確認ができなかったため、安全のため中止しました。', 'Stopped for safety because the extension package could not be verified.'],
  [/Unsafe ZIP entry|Invalid extension worker|Invalid extension page|Invalid extension URL/i, '拡張機能のファイル形式が正しくないため読み込めませんでした。', 'Could not load the extension because its files are invalid.'],
  [/Cannot identify the extension tab|Extension unavailable/i, '拡張機能の画面を開けませんでした。タイルを再読み込みしてからやり直してください。', 'Could not open the extension view. Reload the tile and try again.'],
  [/Unknown extension/i, '対象の拡張機能が見つかりませんでした。', 'Could not find that extension.'],
]

export function addonErrorMessage(raw: string, en: boolean) {
  const trimmed = raw.trim()
  for (const [pattern, ja, english] of addonErrorTable) {
    if (pattern.test(trimmed)) return en ? english : ja
  }
  return trimmed
}

export function useAddons(enabled = true) {
  const { en } = useContext(UiContext)
  const [items, setItems] = useState<Addon[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(cmd: AddonCommand) {
    setBusy(true)
    setError('')
    try {
      setItems(await window.deck.capabilities.extensions!.extensions(cmd))
    } catch (e) {
      const message = String(e).split('Error: ').pop() || String(e)
      setError(addonErrorMessage(message, en))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!enabled || !window.deck.capabilities.extensions) return
    void run({ action: 'list' })
    return window.deck.onSignal(({ type, value }) => {
      if (type === 'addons' && value) setItems(JSON.parse(value))
    })
  }, [enabled])
  return { items, error, busy, run }
}

export function WebAddonControls({
  item,
  busy,
  run,
  settings = false,
  air = false,
  profile = webExtensionProfile,
}: {
  item: Addon
  busy: boolean
  run: (cmd: AddonCommand) => void
  settings?: boolean
  air?: boolean
  profile?: string
}) {
  const t = useText()
  const independent = profile === webExtensionProfile
  const checked = item.profiles[profile] ?? (!independent && item.defaultOn)
  return (
    <>
      <div className="row">
        <Switch
          label={settings ? t('アカウントなしの Webタイル', 'Web tiles without an account') : item.name}
          checked={checked}
          disabled={busy}
          change={(value) => run({ action: 'toggle', profile, value, key: item.key })}
        />
        {item.options && (
          <button
            type="button"
            className="secondary"
            disabled={busy || !checked}
            aria-label={t(item.name + ' の設定', item.name + ' options')}
            onClick={() => run({ action: 'options', profile, key: item.key })}
          >
            {t('設定', 'Options')}
          </button>
        )}
      </div>
      {independent && item.feedback !== undefined && (checked || item.feedback) && (
        <Switch
          label={t('ブロック件数の集計を許可', 'Allow block counting')}
          detail={
            air
              ? t(
                  'ブロック機能のある拡張機能が 1 つだけ有効なときに、件数をアイコンに表示します。',
                  'Shows the count on the icon only when one blocker is enabled.',
                )
              : t(
                  'アイコンに件数を表示するため、拡張機能にルールと一致した通信先の URL などを読み取る権限を付与します。',
                  'Lets this extension read URLs of requests that match its rules and show the count on its icon.',
                )
          }
          checked={item.feedback}
          disabled={busy}
          change={(value) => run({ action: 'feedback', key: item.key, value })}
        />
      )}
    </>
  )
}

export function WebTileAddons({ profile, air = false }: { profile: string; air?: boolean }) {
  const t = useText()
  const { items, busy, error, run } = useAddons()
  return (
    <section className="web-addon-settings">
      <h3>{t('拡張機能', 'Extensions')}</h3>
      {!!items.length && (
        <p className="hint">
          {profile
            ? t(
                'このアカウントの X タイルと、このアカウントから開いた Webタイルに適用されます。',
                'Applies to this account’s X tiles and Web tiles opened from it.',
              )
            : t(
                'どの X アカウントにも結び付いていない Webタイルに適用されます。',
                'Applies to Web tiles that are not linked to an X account.',
              )}
          {t('拡張機能は開いたページの内容やログイン状態を読み取れます。', ' Extensions can read pages you open.')}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!items.length && !busy && !error && (
        <p className="hint">{t('拡張機能がありません', 'No extensions installed')}</p>
      )}
      {items.map((item) => (
        <WebAddonControls
          key={item.key}
          item={item}
          busy={busy}
          run={run}
          air={air}
          profile={profile || webExtensionProfile}
        />
      ))}
    </section>
  )
}
