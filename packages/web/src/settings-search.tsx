import { useState } from 'react'
import { Search } from 'lucide-react'
import { settingsPages as pages } from '@timelinedeck/core/panels'
import type { Info } from '@timelinedeck/core/model'
import { useText } from './controls'

// Each label is the text at the start of the item on its page. A search result jumps to that text.
// The last column holds other words people may look for.
export const settingsIndex: [page: number, ja: string, en: string, words?: string][] = [
  [pages.general, '言語', 'Language', '日本語 英語 english'],
  [
    pages.general,
    'タイムラインのスクロールでアクティブにする',
    'Activate on timeline scroll',
    'ホイール 選択 wheel',
  ],
  [pages.general, '投稿画面を事前に読み込む', 'Preload composer', '起動 速度'],
  [
    pages.general,
    '投稿後はデッキのメインアカウントに戻す',
    'Return to the deck’s primary account after posting',
    '切り替え',
  ],
  [pages.general, 'ハードウェアアクセラレーションを使用する', 'Use hardware acceleration', 'GPU 描画'],
  [pages.appearance, 'テーマ', 'Theme', 'ダーク ライト 色 dark light'],
  [pages.appearance, 'ページ倍率', 'Page zoom', 'ズーム 拡大 縮小'],
  [pages.appearance, '文字の大きさ', 'Text size', 'フォントサイズ font size'],
  [pages.appearance, 'フォント', 'Font', '書体 明朝 ゴシック'],
  [pages.appearance, 'ポスト本文を広く表示', 'Widen post text', '幅'],
  [pages.appearance, '画像と動画の拡大', 'Enlarge photos and videos', '保存ボタン ダウンロード フレーム'],
  [
    pages.appearance,
    '投稿時刻の横の検索ボタン（直前のポストとリポスト）',
    'Earlier posts and reposts button',
    '直前',
  ],
  [
    pages.refresh,
    '無操作で自動更新を一時停止するまでの時間（分）',
    'Pause automatic refresh after inactivity (minutes)',
    '離席 アイドル idle',
  ],
  [pages.refresh, 'レート制限で残す割合（%）', 'Rate limit reserve (%)', '取り置き 手動'],
  [pages.refresh, 'タイムラインの軽量表示（試験版）', 'Lightweight timelines (experimental)', '共有 通信量'],
  [pages.filters, '禁止ワード', 'Blocked words', 'ミュート 非表示 NG mute'],
  [pages.filters, '許可ワード', 'Allowed words', '例外'],
  [pages.filters, 'タイムラインと返信欄の広告を非表示', 'Hide ads in timelines and replies', 'プロモーション'],
  [pages.links, 'リンクを開く場所', 'Open links in', '優先するブラウザ 既定 preferred'],
  [pages.links, '外部ブラウザの種類', 'External browser app', 'Edge Chrome Firefox'],
  [pages.links, 'ダウンロード', 'Downloads', '保存先 フォルダー'],
  [pages.tiles, 'カラム幅（px）', 'Column width (px)', 'タイル'],
  [pages.tiles, 'X のサイドバー', 'X sidebar'],
  [pages.tiles, 'ホームの投稿ボックス', 'Inline home composer'],
  [pages.tiles, 'X のページヘッダー', 'X page header'],
  [pages.tiles, '自動更新する', 'Refresh automatically', '間隔 秒 リロード interval'],
  [pages.tiles, '画像を縮小', 'Shrink images', '動画 サムネイル'],
  [pages.tiles, '画像をぼかす', 'Blur images', 'センシティブ'],
  [pages.tiles, '投稿者の国・地域を表示', 'Show author country or region'],
  [pages.tiles, 'ポストの言語', 'Post languages', '絞り込み filter'],
  [pages.tiles, 'スヌーズするトピックの既定値', 'Default snoozed topics', 'おすすめ'],
  [pages.accounts, '既定のアカウント', 'Default account', 'プロフィール 切り替え'],
  [pages.accounts, 'X アカウントを追加', 'Add X account', 'ログイン login'],
  [pages.decks, '新規デッキを作成', 'Create a deck', '名前 並び順 削除'],
  [pages.shortcuts, 'ショートカットキー', 'Shortcuts', 'キーボード 割り当て'],
  [pages.extensions, 'Chrome ウェブストアから追加', 'Install from Chrome Web Store', '拡張機能'],
  [pages.extensions, 'GitHub リリースから追加', 'Install a GitHub release', '拡張機能'],
  [pages.data, '設定ファイル', 'Settings', 'エクスポート 復元 バックアップ 保存先 export restore'],
  [pages.about, 'バージョン情報', 'About', '更新 ライセンス フィードバック update license'],
]

export function findSetting(body: Element, label: string) {
  const items = body.querySelectorAll('label, h2, h3, summary, button, .line > span')
  return Array.from(items).find((el) => el.textContent.trim().startsWith(label))
}

export function revealSetting(body: Element, label: string) {
  const found = findSetting(body, label)
  const item = found?.closest('.line') ?? found
  if (!item) return
  item.scrollIntoView({ block: 'center' })
  item.classList.add('found')
  // Keep the search field focused only when there is nothing to operate.
  item.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true })
  const timer = window.setTimeout(() => item.classList.remove('found'), 2000)
  return () => {
    clearTimeout(timer)
    item.classList.remove('found')
  }
}

const normal = (text: string) => text.normalize('NFKC').toLowerCase()

export function SettingsSearch({
  available,
  titles,
  info,
  visit,
}: {
  available: number[]
  titles: readonly (readonly [number, unknown, string])[]
  info: Info
  visit: (target: { page: number; find?: string }) => void
}) {
  const t = useText()
  const [query, setQuery] = useState('')
  const words = normal(query).split(/\s+/).filter(Boolean)
  const missing = (label: string) =>
    (label === 'タイムラインの軽量表示（試験版）' && !['Electron', 'WebView2'].includes(info.runtime.name)) ||
    (label === 'ダウンロード' && !window.deck.capabilities.downloads)
  const results = words.length
    ? settingsIndex.filter(([page, ja, en, more = '']) => {
        if (!available.includes(page) || missing(ja)) return false
        const title = titles.find(([id]) => id === page)?.[2] ?? ''
        const text = normal([ja, en, more, title].join(' '))
        return words.every((word) => text.includes(word))
      })
    : []
  function go([page, ja, en]: (typeof settingsIndex)[number]) {
    setQuery('')
    visit({ page, find: t(ja, en) })
  }
  return (
    <div className="settings-search">
      <label>
        <Search size={15} aria-hidden />
        <input
          type="search"
          value={query}
          placeholder={t('設定を検索', 'Search settings')}
          aria-label={t('設定を検索', 'Search settings')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && results[0]) go(results[0])
            if (e.key === 'Escape' && query) {
              e.stopPropagation()
              e.nativeEvent.stopImmediatePropagation()
              setQuery('')
            }
          }}
        />
      </label>
      {words.length > 0 && (
        <div className="settings-results" role="group" aria-label={t('検索結果', 'Search results')}>
          {results.map((item) => (
            <button key={item[0] + item[2]} type="button" onClick={() => go(item)}>
              <span>
                {t(item[1], item[2])}
                <small>{titles.find(([id]) => id === item[0])?.[2]}</small>
              </span>
            </button>
          ))}
          {!results.length && <small>{t('該当する設定はありません', 'No matching settings')}</small>}
        </div>
      )}
    </div>
  )
}
