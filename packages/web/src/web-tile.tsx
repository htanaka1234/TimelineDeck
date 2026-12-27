import { useState, type CSSProperties } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink, Puzzle } from 'lucide-react'
import { chromeStoreId, webExtensionProfile, type Addon, type WebNavigation } from '@timelinedeck/core/model'
import { IconButton } from './controls'
import { addonErrorMessage, useAddons } from './web-addons'

function StoreInstall({ url, en }: { url: string; en: boolean }) {
  const { items, error, busy, run } = useAddons()
  const id = chromeStoreId(url)
  const installed = items.find((item) => item.storeId === id)
  return (
    <div className="store-install">
      {installed ? (
        <small>
          {en ? 'Installed · Turn on or off in tile settings' : '追加済み · タイル設定でオン・オフできます'}
        </small>
      ) : (
        <button className="primary" disabled={busy} onClick={() => run({ action: 'install', key: url })}>
          {busy ? (en ? 'Checking…' : '確認中…') : en ? 'Add to TimelineDeck' : 'TimelineDeck に追加'}
        </button>
      )}
      {(error || installed?.error) && (
        <small role="alert" className="error">
          {error || addonErrorMessage(installed!.error!, en)}
        </small>
      )}
    </div>
  )
}

export function WebTile({
  id,
  profile,
  url,
  navigation,
  addons,
  en,
}: {
  id: string
  profile: string
  url: string
  navigation?: WebNavigation
  addons: Addon[]
  en: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const address = draft ?? (navigation?.url || url)
  async function submit(shift = false) {
    const opened = await window.deck.capabilities.web!.webAddress(id, address, shift).catch(() => false)
    setInvalid(!opened)
    if (opened) setDraft(undefined)
  }
  const actions = addons.flatMap(({ key, name, options, webAction, accountActions }) => {
    const action = profile ? accountActions?.[profile] : webAction
    return action ? [{ key, name, options, action }] : []
  })
  const t = (ja: string, english: string) => (en ? english : ja)
  return (
    <>
      <form
        className="web-toolbar"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <IconButton
          icon={ArrowLeft}
          size={16}
          label={t('戻る', 'Back')}
          disabled={!navigation?.back}
          onClick={() => window.deck.command(id, 'back')}
        />
        <IconButton
          icon={ArrowRight}
          size={16}
          label={t('進む', 'Forward')}
          disabled={!navigation?.forward}
          onClick={() => window.deck.command(id, 'forward')}
        />
        <input
          className="web-address"
          type="text"
          inputMode="url"
          spellCheck={false}
          autoComplete="off"
          aria-label={t('アドレス', 'Address')}
          aria-invalid={invalid || undefined}
          placeholder="https://"
          value={address}
          onBlur={() => {
            setDraft(undefined)
            setInvalid(false)
          }}
          onChange={(event) => {
            setDraft(event.target.value)
            setInvalid(false)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submit(true)
            }
            if (event.key === 'Escape' && draft !== undefined) {
              event.stopPropagation()
              setDraft(undefined)
              setInvalid(false)
            }
          }}
        />
        {actions.length > 0 && (
          <div className="web-actions">
            {actions.map(({ key, name, action, options }) => {
              const state = navigation?.actions?.[action.id]
              const icon = state?.icon ?? action.icon
              return (
                <button
                  key={key}
                  type="button"
                  className="icon"
                  title={state?.text ? name + ' · ' + state.text : name}
                  aria-label={name}
                  aria-description={state?.text || undefined}
                  aria-haspopup={action.popup ? 'dialog' : undefined}
                  disabled={!action.popup && !options}
                  onClick={(event) => {
                    const { x, y, width, height } = event.currentTarget.getBoundingClientRect()
                    if (action.popup) void window.deck.capabilities.extensions!.extensionPopup(id, key, { x, y, width, height })
                    else
                      void window.deck.capabilities.extensions!.extensions({
                        action: 'options',
                        key,
                        profile: profile || webExtensionProfile,
                      })
                  }}
                >
                  {icon ? <img width={16} height={16} src={icon} alt="" /> : <Puzzle size={16} />}
                  {state?.text && (
                    <span
                      className="web-badge"
                      style={{ '--badge': state.background, color: state.color } as CSSProperties}
                    >
                      {Array.from(state.text).slice(0, 4).join('')}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        )}
        <IconButton
          icon={ExternalLink}
          size={16}
          disabled={!navigation?.url && !url}
          label={t('外部ブラウザで開く', 'Open in external browser')}
          onClick={() => window.deck.command(id, 'web-external')}
        />
      </form>
      {window.deck.capabilities.extensions && navigation && !navigation.failed && chromeStoreId(navigation.url) && (
        <StoreInstall key={navigation.url} url={navigation.url} en={en} />
      )}
      {invalid && (
        <small className="web-message error" role="alert">
          {t(
            '「https://」などの Web ページの URL を入力してください（キーワード検索はできません）',
            'Enter a web address, such as example.com or https://example.com. Keyword search is unavailable.',
          )}
        </small>
      )}
      <div className="web" id={'web-' + id} data-failed={navigation?.failed || undefined}>
        <span className="web-clip" />
        {navigation?.failed && (
          <div className="web-message" role="status">
            {t(
              'ページを開けませんでした。URL やインターネット接続を確認してください。',
              'Could not open the page. Check the URL and your internet connection.',
            )}
          </div>
        )}
      </div>
    </>
  )
}
