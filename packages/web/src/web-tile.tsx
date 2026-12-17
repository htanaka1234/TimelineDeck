import { useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import { type WebNavigation } from '@timelinedeck/core/model'
import { IconButton } from './controls'

export function WebTile({
  id,
  url,
  navigation,
  en,
}: {
  id: string
  url: string
  navigation?: WebNavigation
  en: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const [invalid, setInvalid] = useState(false)
  const address = draft ?? (navigation?.url || url)
  const t = (ja: string, english: string) => (en ? english : ja)
  return (
    <>
      <form
        className="web-toolbar"
        onSubmit={async (event) => {
          event.preventDefault()
          const opened = await window.deck.webAddress(id, address).catch(() => false)
          setInvalid(!opened)
          if (opened) setDraft(undefined)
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
            if (event.key === 'Escape' && draft !== undefined) {
              event.stopPropagation()
              setDraft(undefined)
              setInvalid(false)
            }
          }}
        />
        <IconButton
          icon={ExternalLink}
          size={16}
          disabled={!navigation?.url && !url}
          label={t('外部ブラウザーで開く', 'Open in external browser')}
          onClick={() => window.deck.command(id, 'web-external')}
        />
      </form>
      {invalid && (
        <small className="web-message error" role="alert">
          {t('Web の URL を指定してください', 'Enter a web URL')}
        </small>
      )}
      <div className="web" id={'web-' + id} data-failed={navigation?.failed || undefined}>
        <span className="web-clip" />
        {navigation?.failed && (
          <div className="web-message" role="status">
            {t('ページを開けませんでした', 'Could not open the page')}
          </div>
        )}
      </div>
    </>
  )
}
