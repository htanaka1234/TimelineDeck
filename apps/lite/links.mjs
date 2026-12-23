import { isHandle, postUrl, webUrl } from '@timelinedeck/core/model'

export function postMenu(state, deck, tile, target, en) {
  const read = (value, limit = 8192) =>
    typeof value === 'string' && value.length <= limit && value.trim() ? value : undefined
  const text = read(target.text, 65536)
  const body = read(target.body, 65536)
  const post = postUrl(read(target.post) ?? '')
  const author =
    read(target.author, 15) ??
    (!text || text === body ? post.match(/^https:\/\/x\.com\/(\w+)\/status\//)?.[1] : undefined)
  const items = []
  if (text && text !== body) items.push({ label: en ? 'Copy' : 'コピー', copy: text })
  if (body) items.push({ label: en ? 'Copy post text' : '本文をコピー', copy: body })
  if (text) items.push({ label: en ? 'Search X' : 'Xで検索', search: text })
  if (author && isHandle(author))
    items.push({ label: en ? 'Search @' + author : '@' + author + ' を検索', search: '@' + author })
  const opening = []
  if (text) {
    const url = new URL('https://www.google.com/search')
    url.searchParams.set('q', text)
    opening.push({ label: en ? 'Search the web' : 'Webで検索', url: url.href })
  }
  if (post) opening.push({ label: en ? 'Open post' : 'ポストを開く', url: post })
  const link = webUrl(read(target.link) ?? '')
  const image = webUrl(read(target.image) ?? '')
  if (link) opening.push({ label: en ? 'Open link' : 'リンクを開く', url: link.href })
  if (image) opening.push({ label: en ? 'Open image' : '画像を開く', url: image.href })
  if (!items.length && !opening.length) return null

  const web = state.prefs.preferredBrowser === 'web'
  const suffix = en ? ' (default)' : '（既定）'
  const destinations = [
    {
      label: (en ? 'External browser' : '外部ブラウザ') + (web ? '' : suffix),
      destination: { type: web ? 'external' : 'preferred' },
    },
    { label: (en ? 'Browser tile' : 'ブラウザタイル') + (web ? suffix : ''), destination: { type: 'web', tile } },
    { label: en ? 'New tile' : '新しいタイル', destination: { type: 'adjacent', tile } },
  ]
  for (const { id, title } of state.decks) {
    if (id === deck) continue
    const label = (title || (en ? 'Main deck' : 'メインデッキ')).replaceAll('&', '&&')
    destinations.push({ label, destination: { type: 'deck', id, tile } })
  }
  return { items, opening, destinations }
}
