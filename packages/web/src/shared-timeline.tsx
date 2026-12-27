import { useMemo } from 'react'
import type { Column, Preferences } from '@timelinedeck/core/model'
import { filterPosts, type TimelinePost } from '@timelinedeck/core/shared-timeline'

export function SharedTimeline({
  column,
  prefs,
  en,
  posts,
  error,
  retry,
  open,
  original,
}: {
  column: Column
  prefs: Preferences
  en: boolean
  posts?: TimelinePost[]
  error?: string
  retry: () => void
  open: (url: string) => void
  original: () => void
}) {
  const visible = useMemo(
    () => posts && filterPosts(posts, column, prefs),
    [posts, column.filter, column.wordIds, column.showReposts, prefs],
  )
  const t = (ja: string, english: string) => (en ? english : ja)
  return (
    <div className="web" id={'web-' + column.id}>
      <span className="web-clip" />
      <div className="shared-timeline" id={'feed-' + column.id} tabIndex={0}>
        <div className="shared-bar">
          {t('文字だけ表示', 'Text-only view')}
          <button className="secondary open-original" onClick={original}>
            {t('通常の X 画面に戻す', 'Switch to normal X view')}
          </button>
        </div>
        {error && (
          <div role="alert">
            <p>{error}</p>
            <button className="secondary" onClick={retry}>
              {t('再試行', 'Retry')}
            </button>
          </div>
        )}
        {!error && !visible?.length && (
          <p>
            {!posts
              ? t('読み込み中…', 'Loading…')
              : posts.length
                ? t('条件に合うポストはありません', 'No matching posts')
                : t(
                    'ポストを読み込めません。通常の X 画面で確認できます。',
                    'Could not load posts. Check the normal X view.',
                  )}
          </p>
        )}
        {visible?.map((post) => (
          <article key={post.url}>
            <button onClick={() => open(post.url)}>
              <strong>{post.author}</strong>
              <small>
                {post.repost && t('リポスト · ', 'Repost · ')}
                {post.ad && t('広告 · ', 'Ad · ')}
                {post.time}
              </small>
              <span>{post.text || t('X でポストを見る', 'View post on X')}</span>
              {post.quotedTexts?.map((text, i) => (
                <blockquote key={i}>{text}</blockquote>
              ))}
            </button>
          </article>
        ))}
        {!!visible?.length && (
          <button className="secondary" onClick={original}>
            {t('通常の X 画面で続きを見る', 'Continue in normal X view')}
          </button>
        )}
      </div>
    </div>
  )
}
