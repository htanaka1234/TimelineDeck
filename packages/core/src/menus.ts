import { isHandle, postUrl, webUrl, type PostMenuTarget, type State } from './model.ts'
import type { LinkDestination } from './workspace.ts'

export type MenuAction =
  | { type: 'copy'; text: string }
  // Search in a window of its own.
  | { type: 'search'; query: string }
  | { type: 'open'; url: string; destination: LinkDestination }
  | { type: 'copy-image' | 'save-image'; url: string }
  | { type: 'page'; command: 'back' | 'reload' }
  | { type: 'deck'; action: DeckMenuAction }

// The deck carries these out itself.
export type DeckMenuAction =
  | { type: 'block-word'; text: string }
  | { type: 'search-tile'; query: string }
  | { type: 'profile-tile'; handle: string }

// An item without a label is a separator.
export type MenuItem<Action = MenuAction> = {
  label?: string
  enabled?: boolean
  checked?: boolean
  action?: Action
  items?: MenuItem<Action>[]
}

// Joins the groups that have items with separators.
export function menuGroups<Action>(...groups: MenuItem<Action>[][]): MenuItem<Action>[] {
  return groups.filter((group) => group.length).flatMap((group, i) => (i ? [{}, ...group] : group))
}

// Native menus read & as a mnemonic.
export const menuText = (text: string) => text.replaceAll('&', '&&')

// The largest version of an attached photo. Other images are used as they are.
export function photoUrl(raw: string) {
  const url = new URL(raw)
  if (url.origin !== 'https://pbs.twimg.com' || !url.pathname.startsWith('/media/')) return url.href
  if (!url.searchParams.has('format')) return url.href
  // The clipboard and many apps cannot read WebP. X also serves these photos as JPEG.
  if (url.searchParams.get('format') === 'webp') url.searchParams.set('format', 'jpg')
  url.searchParams.set('name', 'orig')
  return url.href
}

function ofPost(link: string, post: string) {
  const { origin, pathname } = new URL(link)
  const base = new URL(post).pathname
  return (
    /^https:\/\/(?:www\.)?(?:x|twitter)\.com$/.test(origin) &&
    new RegExp('^' + base + '(?:/(?:photo|video)/\\d+)?/?$', 'i').test(pathname)
  )
}

export function postMenu(
  state: Pick<State, 'prefs' | 'decks'>,
  deck: string,
  tile: string | undefined,
  target: PostMenuTarget,
  en: boolean,
  // In a browser tile, the page that the menu belongs to.
  page?: { url: string; back: boolean },
): MenuItem[] {
  const t = (ja: string, english: string) => (en ? english : ja)
  const read = (value: unknown, limit = 8192) =>
    typeof value === 'string' && value.length <= limit && value.trim() ? value : undefined
  const body = read(target.body, 65536)
  const text = read(target.text, 65536)
  // Without a selection, the guest reports the text under the pointer, which is the whole post.
  const selected = text !== body ? text : undefined
  const post = postUrl(read(target.post) ?? '')
  const name = read(target.author, 15) ?? post.match(/^https:\/\/x\.com\/(\w+)\/status\//)?.[1]
  const author = name && name !== 'i' && isHandle(name) ? name : undefined
  const image = webUrl(read(target.image) ?? '')?.href
  let link = webUrl(read(target.link) ?? '')?.href
  // A photo links to its own page within the post. "Open post" and "Open image" already cover it.
  if (link && post && ofPost(link, post)) link = undefined

  const web = state.prefs.preferredBrowser === 'web'
  const browserTile: LinkDestination = { type: 'web', tile }
  const open = (label: string, url: string, destination: LinkDestination): MenuItem => ({
    label,
    action: { type: 'open', url, destination },
  })
  const opening: MenuItem[] = []
  const elsewhere: MenuItem[] = []
  const openItem = (label: string, noun: string, url: string) => {
    opening.push(open(label, url, web ? browserTile : { type: 'preferred' }))
    elsewhere.push({
      label: noun,
      items: menuGroups(
        [
          web
            ? open(t('外部ブラウザ', 'External browser'), url, { type: 'external' })
            : open(t('Webタイル', 'Web tile'), url, browserTile),
          open(t('隣に新しいWebタイル', 'New Web tile beside this'), url, { type: 'adjacent', tile }),
        ],
        state.decks
          .filter((d) => d.id !== deck)
          .map((d) =>
            open(menuText(d.title || t('メインデッキ', 'Main deck')), url, { type: 'deck', id: d.id, tile }),
          ),
      ),
    })
  }
  const copy = (label: string, value: string): MenuItem => ({ label, action: { type: 'copy', text: value } })

  const selection: MenuItem[] = []
  if (selected) {
    const query = selected.trim().replace(/\s+/g, ' ')
    selection.push(copy(t('コピー', 'Copy'), selected))
    selection.push({ label: t('Xで検索', 'Search X'), action: { type: 'search', query: selected } })
    const google = new URL('https://www.google.com/search')
    google.searchParams.set('q', selected)
    openItem(t('Webで検索', 'Search the web'), t('Web検索', 'Web search'), google.href)
    selection.push(opening.pop()!)
    if (query.length <= 200)
      selection.push(
        {
          label: t('検索タイルを追加', 'Add search tile'),
          action: { type: 'deck', action: { type: 'search-tile', query } },
        },
        {
          label: t('禁止ワードに追加…', 'Add to blocked words…'),
          action: { type: 'deck', action: { type: 'block-word', text: query } },
        },
      )
  }
  if (post) openItem(t('ポストを開く', 'Open post'), t('ポスト', 'Post'), post)
  if (link) openItem(t('リンクを開く', 'Open link'), t('リンク', 'Link'), link)
  if (image) openItem(t('画像を開く', 'Open image'), t('画像', 'Image'), image)
  const where = t('別の場所で開く', 'Open in')
  if (elsewhere.length)
    opening.push({ label: where, items: elsewhere.length === 1 ? elsewhere[0].items : elsewhere })

  const copying: MenuItem[] = []
  if (post) copying.push(copy(t('ポストのリンクをコピー', 'Copy post link'), post))
  if (body) copying.push(copy(t('本文をコピー', 'Copy post text'), body))
  if (link) copying.push(copy(t('リンクをコピー', 'Copy link'), link))
  if (image) {
    // X serves its own images from one host. In a browser tile, the page itself can copy any image.
    if (page || new URL(image).origin === 'https://pbs.twimg.com')
      copying.push(
        { label: t('画像をコピー', 'Copy image'), action: { type: 'copy-image', url: photoUrl(image) } },
        { label: t('画像を保存…', 'Save image…'), action: { type: 'save-image', url: photoUrl(image) } },
      )
    copying.push(copy(t('画像のリンクをコピー', 'Copy image link'), image))
  }

  const people: MenuItem[] = author
    ? [
        {
          label: t(`@${author} のポストを検索`, `Search posts from @${author}`),
          action: { type: 'search', query: 'from:' + author },
        },
        {
          label: t(`@${author} をタイルで開く`, `Open @${author} in a tile`),
          action: { type: 'deck', action: { type: 'profile-tile', handle: author } },
        },
      ]
    : []

  const current = page && webUrl(page.url)?.href
  const browsing: MenuItem[] =
    current && !selected && !link && !image
      ? [
          {
            label: t('戻る', 'Back'),
            enabled: page.back,
            action: { type: 'page', command: 'back' },
          },
          { label: t('再読み込み', 'Reload'), action: { type: 'page', command: 'reload' } },
          {},
          copy(t('ページのリンクをコピー', 'Copy page link'), current),
          open(t('外部ブラウザで開く', 'Open in external browser'), current, { type: 'external' }),
        ]
      : []
  return menuGroups(selection, opening, copying, people, browsing)
}
