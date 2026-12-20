import { useEffect, useState } from 'react'
import { webExtensionProfile, type Addon, type AddonCommand } from '@timelinedeck/core/model'
import { Switch, useText } from './controls'

export function useAddons(enabled = true) {
  const [items, setItems] = useState<Addon[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(cmd: AddonCommand) {
    setBusy(true)
    setError('')
    try {
      setItems(await window.deck.capabilities.extensions!.extensions(cmd))
    } catch (e) {
      setError(String(e).split('Error: ').pop() || String(e))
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
  profile = webExtensionProfile,
}: {
  item: Addon
  busy: boolean
  run: (cmd: AddonCommand) => void
  settings?: boolean
  profile?: string
}) {
  const t = useText()
  const independent = profile === webExtensionProfile
  const checked = item.profiles[profile] ?? (!independent && item.defaultOn)
  return (
    <>
      <div className="row">
        <Switch
          label={settings ? t('Webブラウジング', 'Web browsing') : item.name}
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
          label={t('拡張機能別の遮断件数を許可', 'Allow per-extension block counts')}
          checked={item.feedback}
          disabled={busy}
          change={(value) => run({ action: 'feedback', key: item.key, value })}
        />
      )}
    </>
  )
}

export function WebTileAddons({ profile }: { profile: string }) {
  const t = useText()
  const { items, busy, error, run } = useAddons()
  return (
    <section className="web-addon-settings">
      <h3>{t('拡張機能', 'Extensions')}</h3>
      {!!items.length && (
        <p className="hint">
          {profile
            ? t(
                'このアカウントのタイムラインとブラウザタイルに適用されます。',
                'These settings apply to this account’s timelines and browser tiles.',
              )
            : t(
                'アカウントを共有しないブラウザタイルに適用されます。',
                'These settings apply to browser tiles without an account.',
              )}
          {t('拡張機能は閲覧したページの内容にアクセスできます。', ' Extensions can read pages you visit.')}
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
          profile={profile || webExtensionProfile}
        />
      ))}
    </section>
  )
}
