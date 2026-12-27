import { useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { settingsPages as pages } from '@timelinedeck/core/panels'
import type { Info } from '@timelinedeck/core/model'
import { useText } from './controls'

// Most results jump to a visible label. Actions outside Settings show directions on the related page.
type Guide = 'searches' | 'tiles' | 'profile' | [ja: string, en: string]
export type SearchTarget = { page: number; find?: string; guide?: Guide }
type Entry = [page: number, ja: string, en: string, words?: string, guide?: Guide]
const patternTerms =
  '正規表現を使う 記号を使った検索 記号検索 RE2JS regex regexp use a regular expression regular expressions pattern matching'

export const settingsIndex: Entry[] = [
  [pages.general, '言語', 'Language', '日本語 英語 english'],
  [
    pages.general,
    'スクロールしたタイルを自動で選ぶ',
    'Select tile on scroll',
    'タイムライン アクティブ ホイール 選択 wheel activate',
  ],
  [pages.general, '投稿画面を裏で開いておく', 'Keep composer preloaded', '事前 起動 速度 メモリ preload'],
  [
    pages.general,
    '投稿したあとメインアカウントに戻す',
    'Return to the deck’s primary account after posting',
    '切り替え',
  ],
  [
    pages.general,
    'ハードウェアアクセラレーションを使用する',
    'Use hardware acceleration (GPU)',
    'GPU 描画 画面の表示を高速化する（GPU使用）',
  ],
  [pages.appearance, 'テーマ', 'Theme', 'ダークモード ライトモード 色 dark light mode'],
  [pages.appearance, 'ページ倍率', 'Page zoom', 'ズーム 拡大 縮小'],
  [pages.appearance, '文字の大きさ', 'Text size', '文字サイズ フォントサイズ font size'],
  [pages.appearance, 'フォント', 'Font', '書体 明朝 ゴシック'],
  [pages.appearance, 'ポストの文章をアイコンの下まで広げる', 'Extend post text under avatars', 'ポスト本文 広く 幅 widen'],
  [pages.appearance, '画像と動画の拡大', 'Enlarge photos and videos', '保存ボタン ダウンロード フレーム 1コマ'],
  [
    pages.appearance,
    'その人の直前の投稿を調べるボタンを表示',
    'Show button to find earlier posts',
    '投稿時刻 検索ボタン 直前 リポスト earlier',
  ],
  [
    pages.tiles,
    '自動更新する',
    'Refresh automatically',
    '差分更新 新着の取得 再読み込み リロード タイルの標準設定 incremental refresh reload auto refresh',
  ],
  [pages.tiles, '更新間隔（秒）', 'Refresh interval (seconds)', '自動更新間隔 全体 auto refresh interval'],
  [pages.accounts, 'アカウントの更新間隔', 'Account refresh interval', '自動更新間隔 標準 既定値', 'tiles'],
  [
    pages.refresh,
    'このタイルの更新間隔',
    'Individual tile refresh interval',
    '自動更新間隔 個別',
    [
      'サイドバーで対象のタイルの「タイル設定」を開き、「自動更新」で変更します。',
      'In the sidebar, open Tile settings for the tile and change Auto refresh.',
    ],
  ],
  [
    pages.refresh,
    '操作しないときに自動更新を止めるまでの時間（分）',
    'Pause automatic refresh after inactivity (minutes)',
    '無操作 離席 アイドル idle',
  ],
  [
    pages.refresh,
    'X のレート制限のうち手動操作用に残す割合（%）',
    'Rate limit reserve (%)',
    '読み込み上限のうち手動用に残す割合（%） 読み込み回数 取り置き リセット 回復 HTTP 429 rate limits quota loading limit for manual use',
  ],
  [
    pages.refresh,
    'タイムラインの軽量表示（試験版）',
    'Lightweight timelines (experimental)',
    'タイムライン共有 タイムラインの共有 共有タイムライン 省メモリ 通信量 読み込み shared timelines Home Search Bookmarks ' +
      'ホーム・検索・ブックマークを文字だけで表示（試験中） 文字だけ表示 Text-only timelines (experimental)',
  ],
  [pages.filters, '禁止ワード', 'Blocked words', `ミュート 非表示 NG mute ${patternTerms}`],
  [pages.filters, '許可ワード', 'Allowed words', `例外 ${patternTerms}`],
  [pages.filters, 'タイムラインと返信欄の広告を非表示', 'Hide ads in timelines and replies', 'プロモーション'],
  [pages.links, 'リンクを開く場所', 'Open links in', '優先するブラウザ 既定 標準 ブラウザタイル Webタイル preferred'],
  [
    pages.links,
    '外部ブラウザの種類',
    'External browser app',
    'Edge Chrome Firefox ブラウザの実行ファイル（.exe）を選択 システム既定 パソコン標準 Choose a browser executable (.exe) system default',
  ],
  [pages.links, 'ダウンロード', 'Downloads', '保存先 フォルダー システム既定 パソコン標準 system default'],
  [
    pages.decks,
    'サイドバーを固定',
    'Pin sidebar',
    'ピン留め 自動的に隠す アイコン表示 auto-hide',
    [
      'デッキの左端にポインターを移動し、サイドバー上部のピンで固定と自動非表示を切り替えます。',
      'Move to the left edge of the deck. Use the pin at the top of the sidebar to switch between pinned and auto-hide.',
    ],
  ],
  [pages.tiles, '列の幅（px）', 'Column width (px)', 'カラム幅 タイル幅 tile width'],
  [pages.tiles, 'X のサイドバー', 'X sidebar'],
  [pages.tiles, 'ホームの投稿ボックス', 'Inline home composer'],
  [pages.tiles, 'X のページヘッダー', 'X page header'],
  [pages.tiles, '画像を縮小', 'Shrink images', '動画 サムネイル'],
  [pages.tiles, '画像をぼかす', 'Blur images', 'センシティブ'],
  [pages.tiles, '投稿者の国・地域を表示', 'Show author country or region'],
  [pages.tiles, 'ポストの言語', 'Post languages', '絞り込み filter'],
  [pages.tiles, 'スヌーズするトピックの既定値', 'Default snoozed topics', 'おすすめから隠す話題の標準設定 スヌーズ トピック'],
  [pages.accounts, '既定のアカウント', 'Default account', '標準のアカウント プロフィール 切り替え'],
  [
    pages.accounts,
    'X アカウントを追加',
    'Add X account',
    'ログイン 2要素認証 二要素認証 login 2FA two-factor authentication',
  ],
  [pages.accounts, '保存済み検索', 'Saved searches', '検索条件 保存した検索', 'searches'],
  [pages.accounts, 'アカウントを削除', 'Remove account', 'アカウント削除 ログアウト 外す delete sign out', 'profile'],
  [
    pages.decks,
    'デッキを削除',
    'Remove a deck',
    'デッキ削除 delete',
    [
      '対象のデッキのごみ箱を押すと、入っているタイルごと削除する確認が出ます。最後のデッキは削除できません。',
      'Use the trash button on the deck to confirm removing the deck and all its tiles. You cannot remove the last deck.',
    ],
  ],
  [
    pages.decks,
    'デッキ名を変更',
    'Rename a deck',
    '名前 並び順 deck name',
    [
      '名前の横の鉛筆でデッキ名を変更します。上下の矢印で並べ替えられます。',
      'Use the pencil beside a deck name to rename it. Use the arrows to reorder decks.',
    ],
  ],
  [
    pages.decks,
    '常に手前に表示',
    'Always on top',
    '最前面 前面固定 ピン留め always-on-top',
    [
      'サイドバーのデッキ名を押し、「常に手前に表示」を切り替えます。',
      'Click the deck name in the sidebar and toggle Always on top.',
    ],
  ],
  [pages.decks, '新規デッキを作成', 'Create a deck'],
  [pages.shortcuts, 'ショートカットキー', 'Shortcuts', 'キーボード 割り当て'],
  [pages.extensions, 'Chrome ウェブストアから追加', 'Install from Chrome Web Store', '拡張機能 Manifest V3'],
  [
    pages.extensions,
    'GitHub Releases から追加',
    'Install from GitHub Releases',
    '配布ページ（GitHub）から追加 GitHub リポジトリの URL リリース 拡張機能 ZIP CRX repository',
  ],
  [
    pages.data,
    '設定ファイル',
    'Settings file',
    '設定をエクスポート（JSON） 保存先と設定の復元 設定ファイル（JSON）を選択 プロファイルの保存先 セッションの保存先 ' +
      'バックアップ Cookie キャッシュ アプリデータ ログイン情報 Electron 版から引き継ぐ ' +
      'Export settings (JSON) Storage and restore Choose settings file Profile folder Session folder backup cache import from Electron',
  ],
  [pages.about, 'バージョン情報', 'About', '更新 ライセンス フィードバック update license'],
]

export function revealSetting(body: Element, label: string) {
  const items = body.querySelectorAll<HTMLElement>(
    'label, h2, h3, summary, button:not([role="tab"]), .line > span',
  )
  const found = Array.from(items).find((el) => el.textContent.trim().startsWith(label))
  if (!found) return
  const item = found.closest('.line') ?? (found.matches('h2, h3') ? found.closest('section') : null) ?? found
  const control = 'input:enabled, select:enabled, button:enabled:not([hidden]), summary'
  const target = item.matches(control)
    ? found
    : (item.querySelector<HTMLElement>('[data-search-focus], .shortcut-keys button') ??
      item.querySelector<HTMLElement>(control) ??
      found)
  if (target.matches('h2, h3')) target.tabIndex = -1
  target.scrollIntoView({ block: 'center' })
  item.classList.add('found')
  target.focus({ preventScroll: true })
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
  visit: (target: SearchTarget) => void
}) {
  const t = useText()
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const words = normal(query).split(/\s+/).filter(Boolean)
  const missing = (label: string) =>
    (label === 'タイムラインの軽量表示（試験版）' && !['Electron', 'WebView2'].includes(info.runtime.name)) ||
    (label === 'ダウンロード' && !window.deck.capabilities.downloads) ||
    (label === '常に手前に表示' && !window.deck.capabilities.desktop && !window.deck.capabilities.openDeck)
  const exact = ([, ja, en]: Entry) => [ja, en].some((label) => normal(label) === words.join(' '))
  const results = words.length
    ? settingsIndex
        .filter(([page, ja, en, more = '']) => {
          if (!available.includes(page) || missing(ja)) return false
          const title = titles.find(([id]) => id === page)?.[2] ?? ''
          const text = normal([ja, en, more, title].join(' '))
          return words.every((word) => text.includes(word))
        })
        .sort((a, b) => Number(exact(b)) - Number(exact(a)))
    : []
  function go([page, ja, en, , guide]: Entry) {
    setQuery('')
    visit({ page, find: t(ja, en), guide })
  }
  return (
    <div
      className="settings-search"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !query || e.nativeEvent.isComposing) return
        e.preventDefault()
        e.stopPropagation()
        e.nativeEvent.stopImmediatePropagation()
        setQuery('')
        input.current?.focus()
      }}
    >
      <label>
        <Search size={15} aria-hidden />
        <input
          ref={input}
          type="search"
          value={query}
          placeholder={t('設定を検索', 'Search settings')}
          aria-label={t('設定を検索', 'Search settings')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || !results[0]) return
            e.preventDefault()
            go(results[0])
          }}
        />
      </label>
      {words.length > 0 && (
        <div className="settings-results" role="group" aria-label={t('検索結果', 'Search results')}>
          {results.map((item) => (
            <button key={item[0] + item[2]} type="button" onClick={() => go(item)}>
              <span>
                {t(item[1], item[2])}
                <small>
                  {item[0] === pages.tiles && t('全体 · ', 'Global · ')}
                  {titles.find(([id]) => id === item[0])?.[2]}
                </small>
              </span>
            </button>
          ))}
          {!results.length && <small>{t('該当する設定はありません', 'No matching settings')}</small>}
        </div>
      )}
    </div>
  )
}
