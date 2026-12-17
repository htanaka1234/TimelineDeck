import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SettingsPage } from '@timelinedeck/core/panels'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { compileWord, type WordList, type WordRule } from '@timelinedeck/core/words'
import { IconButton, useText } from './controls'
import { id, type State } from '@timelinedeck/core/model'
import type { Change } from '@timelinedeck/core/workspace'

export function WordSettings({
  list,
  request,
  state,
  change,
  notify,
}: {
  list: WordList
  request?: SettingsPage
  state: State
  change: (action: Change) => Promise<boolean>
  notify: (message: string) => void
}) {
  const t = useText()
  const allowed = list === 'allowedWords'
  const title = allowed ? t('許可ワード', 'Allowed words') : t('禁止ワード', 'Blocked words')
  const [draft, edit] = useState<WordRule>()
  const [sample, setSample] = useState('')
  const [deleting, confirm] = useState('')
  const words = state.prefs[list] ?? []
  const columns = state.decks.flatMap((deck) => deck.columns).filter((c) => c.kind !== 'web')
  const editing = words.some((word) => word.id === draft?.id)
  const compiled = useMemo(() => {
    if (!draft?.pattern.trim()) return
    try {
      return compileWord(draft)
    } catch {
      return null
    }
  }, [draft])
  const duplicate =
    draft &&
    words.some((w) => w.id !== draft.id && w.pattern === draft.pattern && w.ignoreCase === draft.ignoreCase)
  const match = compiled && sample ? compiled.matcher(sample) : null
  function open(word?: WordRule) {
    confirm('')
    setSample('')
    edit(word)
  }
  const section = useRef<HTMLElement>(null)
  // The same Settings window may already have an unfinished pattern.
  useLayoutEffect(() => {
    if (!request) return
    if (!draft) open({ id: id(), pattern: '', ignoreCase: false })
    const frame = requestAnimationFrame(() => {
      section.current?.scrollIntoView({ block: 'start' })
      section.current?.querySelector('input')?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [request])
  return (
    <section ref={section} className="word-settings" aria-label={title}>
      <div className="row">
        <h3 className="grow">{title}</h3>
        {!draft && (
          <button className="chip" onClick={() => open({ id: id(), pattern: '', ignoreCase: false })}>
            <Plus size={15} />
            {allowed ? t('許可ワードを追加', 'Add allowed word') : t('禁止ワードを追加', 'Add blocked word')}
          </button>
        )}
      </div>
      <small>
        {allowed
          ? t(
              '本文や引用が一致すると、禁止ワード以外のフィルターにかかわらず表示します。',
              'Matching posts and quotes bypass all filters except blocked words.',
            )
          : t(
              'タイル設定で選ぶと、本文や引用に一致するポストを非表示にします。',
              'Enable a pattern in tile settings to hide matching posts and quotes.',
            )}
      </small>
      {draft && (
        <form
          className="word-editor"
          onSubmit={async (event) => {
            event.preventDefault()
            if (compiled && !duplicate && (await change({ type: 'save-word', list, word: draft }))) open()
          }}
        >
          <label className="field">
            {t('正規表現', 'Regular expression')}
            <input
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={draft.pattern}
              aria-invalid={compiled === null || !!duplicate}
              placeholder={t('例　懸賞|プレゼント企画', 'Example  giveaway|raffle')}
              onChange={(e) => edit({ ...draft, pattern: e.target.value })}
            />
          </label>
          {compiled === null ? (
            <small role="alert" className="error">
              {t(
                '正規表現が無効です。括弧や記号を確認してください。先読みや後方参照は使えません。',
                'Invalid pattern. Check the syntax. Lookaheads and backreferences are unsupported.',
              )}
            </small>
          ) : duplicate ? (
            <small role="alert" className="error">
              {t('この正規表現は登録済みです。', 'This pattern already exists.')}
            </small>
          ) : (
            <small>
              {t('RE2 形式で入力します。前後の / は不要です。', 'Use RE2 syntax without surrounding slashes.')}
            </small>
          )}
          <label className="row word-case">
            <input
              type="checkbox"
              checked={draft.ignoreCase}
              onChange={(e) => edit({ ...draft, ignoreCase: e.target.checked })}
            />
            {t('大文字と小文字を区別しない', 'Ignore case')}
          </label>
          <label className="field">
            {t('サンプル文字列', 'Sample text')}
            <textarea
              value={sample}
              rows={3}
              spellCheck={false}
              onChange={(e) => setSample(e.target.value)}
              placeholder={t('ここにポストの本文を入力して確認', 'Enter post text to check for a match')}
            />
          </label>
          <div className="word-result" role="status">
            {match &&
              (match.find() ? (
                <>
                  <Check size={16} />
                  {t('一致しました', 'Match')} <mark>{match.group(0) || t('空文字', 'Empty match')}</mark>
                </>
              ) : (
                t('一致しません', 'No match')
              ))}
          </div>
          <div className="row">
            <button type="button" className="secondary" onClick={() => open()}>
              {t('キャンセル', 'Cancel')}
            </button>
            <button className="primary" disabled={!compiled || !!duplicate}>
              {editing ? t('変更を保存', 'Save changes') : t('登録', 'Save')}
            </button>
          </div>
        </form>
      )}
      {words.map((word) => {
        const count = columns.filter((c) => c.wordIds?.includes(word.id)).length
        const all = count > 0 && count === columns.length
        return (
          <div key={word.id} className="line word-entry">
            <span className="grow">
              <WordLabel word={word} />
              <small>
                {t(
                  count + ' / ' + columns.length + ' タイルで有効',
                  'Enabled in ' + count + ' of ' + columns.length + ' tiles',
                )}
              </small>
            </span>
            {deleting === word.id ? (
              <>
                <button
                  className="danger"
                  onClick={async () => {
                    if (await change({ type: 'remove-word', id: word.id })) confirm('')
                  }}
                >
                  {allowed
                    ? t('許可ワードを削除', 'Delete allowed word')
                    : t('禁止ワードを削除', 'Delete blocked word')}
                </button>
                <IconButton icon={X} label={t('キャンセル', 'Cancel')} onClick={() => confirm('')} />
              </>
            ) : (
              <>
                <button
                  className="chip"
                  disabled={!columns.length || !!draft}
                  onClick={async () => {
                    if (await change({ type: 'apply-word', id: word.id, enabled: !all }))
                      notify(
                        all
                          ? t('全タイルで解除しました', 'Disabled in all tiles')
                          : t('全タイルに適用しました', 'Applied to all tiles'),
                      )
                  }}
                >
                  {all
                    ? t('全てのタイルから解除', 'Disable in all tiles')
                    : t('全てのタイルに適用', 'Apply to all tiles')}
                </button>
                <IconButton
                  icon={Pencil}
                  label={t('編集', 'Edit')}
                  disabled={!!draft}
                  onClick={() => open(word)}
                />
                <IconButton
                  icon={Trash2}
                  label={t('削除', 'Delete')}
                  disabled={!!draft}
                  onClick={() => confirm(word.id)}
                />
              </>
            )}
          </div>
        )
      })}
    </section>
  )
}

export function WordLabel({ word }: { word: WordRule }) {
  const t = useText()
  return (
    <code className="word-label">
      {word.pattern}
      {word.ignoreCase && <span title={t('大文字と小文字を区別しない', 'Ignore case')}>i</span>}
    </code>
  )
}
