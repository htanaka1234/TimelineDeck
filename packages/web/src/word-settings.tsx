import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SettingsPage } from '@timelinedeck/core/panels'
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react'
import { compileWord, plainPattern, plainText, type WordList, type WordRule } from '@timelinedeck/core/words'
import { IconButton, titleOf, UiContext, useText } from './controls'
import { id, type State } from '@timelinedeck/core/model'
import type { Change } from '@timelinedeck/core/workspace'

type Draft = {
  id: string
  text: string
  regex: boolean
  ignoreCase: boolean
  whole: boolean
  priority: boolean
  sample: string
  everywhere: boolean
  // The chosen tiles while the word does not apply everywhere.
  tiles: string[]
}
export type WordDrafts = Partial<Record<WordList, Draft>>
const blank = (text = '', tile?: string): Draft => ({
  id: id(),
  text,
  regex: false,
  ignoreCase: false,
  whole: false,
  priority: false,
  sample: '',
  everywhere: !tile,
  tiles: tile ? [tile] : [],
})

export function WordSettings({
  list,
  request,
  drafts,
  setDrafts,
  state,
  change,
  notify,
}: {
  list: WordList
  request?: SettingsPage
  drafts: WordDrafts
  setDrafts: (update: (drafts: WordDrafts) => WordDrafts) => void
  state: State
  change: (action: Change) => Promise<boolean>
  notify: (message: string) => void
}) {
  const t = useText()
  const allowed = list === 'allowedWords'
  const title = allowed ? t('許可ワード', 'Allowed words') : t('禁止ワード', 'Blocked words')
  const { en } = useContext(UiContext)
  const draft = drafts[list]
  const sample = draft?.sample
  const edit = (next?: Draft) => setDrafts((all) => ({ ...all, [list]: next }))
  const [deleting, confirm] = useState('')
  const words = state.prefs[list] ?? []
  const decks = state.decks
    .map((deck) => ({ ...deck, columns: deck.columns.filter((c) => c.kind !== 'web') }))
    .filter((deck) => deck.columns.length)
  const columns = decks.flatMap((deck) => deck.columns)
  const editing = words.some((word) => word.id === draft?.id)
  const word = useMemo((): WordRule | undefined => {
    if (!draft?.text.trim()) return
    return {
      id: draft.id,
      pattern: draft.regex ? draft.text : plainPattern(draft.text.trim()),
      ignoreCase: draft.ignoreCase,
      ...(draft.whole ? { scope: 'post' } : {}),
      ...(draft.priority ? { priority: true } : {}),
      ...(draft.everywhere ? { everywhere: true } : {}),
    }
  }, [draft])
  const compiled = useMemo(() => {
    if (!word) return
    try {
      return compileWord(word)
    } catch {
      return null
    }
  }, [word])
  const duplicate =
    word &&
    words.some(
      (w) =>
        w.id !== word.id &&
        w.pattern === word.pattern &&
        w.ignoreCase === word.ignoreCase &&
        w.scope === word.scope,
    )
  const match = compiled && sample ? compiled.matcher(sample) : null
  function open(next?: Draft) {
    confirm('')
    edit(next)
  }
  function openWord({ id, pattern, ignoreCase, scope, priority, everywhere }: WordRule) {
    const text = plainText(pattern)
    open({
      id,
      text: text ?? pattern,
      regex: text === undefined,
      ignoreCase,
      whole: scope === 'post',
      priority: !!priority,
      sample: '',
      everywhere: !!everywhere,
      tiles: columns.filter((c) => c.wordIds?.includes(id)).map((c) => c.id),
    })
  }
  const section = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (!request) return
    // Keep an unfinished word. A word chosen in the menu replaces an empty one.
    if (!draft?.text.trim()) open(blank(request.word, request.tile))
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
          <button className="chip" onClick={() => open(blank())}>
            <Plus size={15} />
            {allowed ? t('許可ワードを追加', 'Add allowed word') : t('禁止ワードを追加', 'Add blocked word')}
          </button>
        )}
      </div>
      <small>
        {allowed
          ? t(
              '一致したポストを、広告・リポスト・国や言語の非表示設定にかかわらず表示します。既定では禁止ワードが優先されます。',
              'Matching posts bypass the ad, repost, region and language filters (blocked words still take priority by default).',
            )
          : t(
              '一致したポストを、適用したタイルで非表示にします。',
              'Hides matching posts in the tiles you choose.',
            )}
      </small>
      {draft && (
        <form
          className="word-editor"
          onSubmit={async (event) => {
            event.preventDefault()
            if (!word || !compiled || duplicate) return
            const tiles = draft.everywhere ? undefined : draft.tiles
            if (await change({ type: 'save-word', list, word, tiles })) open()
          }}
        >
          <label className="field">
            {draft.regex ? t('正規表現', 'Regular expression') : t('ワード', 'Word')}
            <input
              autoFocus
              className={draft.regex ? 'word-pattern' : undefined}
              autoComplete="off"
              spellCheck={false}
              value={draft.text}
              aria-invalid={compiled === null || !!duplicate}
              placeholder={
                draft.regex
                  ? t('例　懸賞|プレゼント企画', 'Example  giveaway|raffle')
                  : t('例　プレゼント企画', 'Example  giveaway')
              }
              onChange={(e) => edit({ ...draft, text: e.target.value })}
            />
          </label>
          {compiled === null ? (
            <small role="alert" className="error">
              {t(
                '正規表現が無効です。括弧や記号を確認してください。RE2 では先読み・後読み・後方参照は使えません。',
                'Invalid regular expression. Check the syntax. RE2 does not support lookahead, lookbehind or backreferences.',
              )}
            </small>
          ) : duplicate ? (
            <small role="alert" className="error">
              {t('同じ条件のワードが登録済みです。', 'This word already exists.')}
            </small>
          ) : (
            <small>
              {draft.regex
                ? t(
                    '正規表現は RE2 形式で入力します。前後の「/」は不要です。',
                    'Use RE2 regular expression syntax without surrounding slashes.',
                  )
                : t(
                    '入力した文字列をそのまま検索します。正規表現を使うには「高度な設定」を開きます。',
                    'Matches the text as entered. Open Advanced to use a regular expression.',
                  )}
            </small>
          )}
          <label className="field">
            {t('検索範囲', 'Search in')}
            <select
              value={draft.whole ? 'post' : 'body'}
              onChange={(e) => edit({ ...draft, whole: e.target.value === 'post' })}
            >
              <option value="body">{t('ポスト本文', 'Post text')}</option>
              <option value="post">{t('ポスト全体のテキスト', 'All text on the post')}</option>
            </select>
          </label>
          <small>
            {draft.whole
              ? t(
                  '本文と引用に加え、アカウント名、@ユーザー名、「○○さんがリポスト」などの表示、リンクカードも検索します。',
                  'Searches post and quoted text, account names, @usernames, labels such as “reposted”, and link cards.',
                )
              : t('ポストと引用の本文だけを検索します。', 'Searches only the text of posts and quotes.')}
          </small>
          <label className="row word-case">
            <input
              type="checkbox"
              checked={draft.ignoreCase}
              onChange={(e) => edit({ ...draft, ignoreCase: e.target.checked })}
            />
            {t('大文字と小文字を区別しない', 'Ignore case')}
          </label>
          {allowed && (
            <>
              <label className="row word-case">
                <input
                  type="checkbox"
                  checked={draft.priority}
                  onChange={(e) => edit({ ...draft, priority: e.target.checked })}
                />
                {t('禁止ワードより優先する', 'Override blocked words')}
              </label>
              <small>
                {draft.priority
                  ? t(
                      '一致したポストは、どのフィルターでも非表示になりません。',
                      'No filter hides a matching post.',
                    )
                  : t(
                      '禁止ワードにも一致するポストは非表示になります。',
                      'Posts that also match a blocked word stay hidden.',
                    )}
              </small>
            </>
          )}
          <details open={draft.regex || undefined}>
            <summary>{t('高度な設定', 'Advanced')}</summary>
            <label className="row word-case">
              <input
                type="checkbox"
                checked={draft.regex}
                onChange={(e) => edit({ ...draft, regex: e.target.checked })}
              />
              {t('正規表現を使う', 'Use a regular expression')}
            </label>
          </details>
          <fieldset className="word-tiles">
            <legend>{t('適用するタイル', 'Apply to')}</legend>
            <label className="row">
              <input
                type="radio"
                name={list + '-tiles'}
                checked={draft.everywhere}
                onChange={() => edit({ ...draft, everywhere: true })}
              />
              {t('全てのタイル（今後追加するタイルも含む）', 'All tiles, including tiles added later')}
            </label>
            <label className="row">
              <input
                type="radio"
                name={list + '-tiles'}
                checked={!draft.everywhere}
                onChange={() => edit({ ...draft, everywhere: false })}
              />
              {t('選んだタイルだけ', 'Only the tiles you choose')}
            </label>
            {!draft.everywhere &&
              decks.map((deck) => (
                <div key={deck.id} role="group" aria-label={deck.title || t('メインデッキ', 'Main deck')}>
                  {decks.length > 1 && <small>{deck.title || t('メインデッキ', 'Main deck')}</small>}
                  {deck.columns.map((c) => (
                    <label className="row" key={c.id}>
                      <input
                        type="checkbox"
                        checked={draft.tiles.includes(c.id)}
                        onChange={(e) =>
                          edit({
                            ...draft,
                            tiles: e.target.checked
                              ? [...draft.tiles, c.id]
                              : draft.tiles.filter((tile) => tile !== c.id),
                          })
                        }
                      />
                      {titleOf(c, en)}
                    </label>
                  ))}
                </div>
              ))}
          </fieldset>
          <label className="field">
            {t('サンプル文字列', 'Sample text')}
            <textarea
              value={sample}
              rows={3}
              spellCheck={false}
              onChange={(e) => edit({ ...draft, sample: e.target.value })}
              placeholder={t('ここにポストの文章を入力して確認', 'Enter post text to check for a match')}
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
        const all = !!word.everywhere && count === columns.length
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
                  disabled={!!draft}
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
                    ? t('全タイルから外す', 'Disable in all tiles')
                    : t('全タイルに適用（今後も含む）', 'Apply to all tiles (including future)')}
                </button>
                <IconButton
                  icon={Pencil}
                  label={t('編集', 'Edit')}
                  disabled={!!draft}
                  onClick={() => openWord(word)}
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
  const text = plainText(word.pattern)
  return (
    <span className="word-label">
      {text ?? <code>{word.pattern}</code>}
      {text === undefined && <small>{t('正規表現', 'Regex')}</small>}
      {word.scope === 'post' && <small>{t('ポスト全体', 'All text')}</small>}
      {word.priority && <small>{t('禁止より優先', 'Overrides blocked')}</small>}
      {word.ignoreCase && <small>{t('大小区別なし', 'Ignore case')}</small>}
    </span>
  )
}
