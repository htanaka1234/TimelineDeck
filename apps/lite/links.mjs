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
    opening.push({
      label: en ? 'Search the web' : 'Webで検索',
      where: en ? 'Search the web in' : 'Web検索を開く場所',
      url: url.href,
    })
  }
  if (post)
    opening.push({
      label: en ? 'Open post' : 'ポストを開く',
      where: en ? 'Open post in' : 'ポストを開く場所',
      url: post,
    })
  const link = webUrl(read(target.link) ?? '')
  const image = webUrl(read(target.image) ?? '')
  if (link)
    opening.push({
      label: en ? 'Open link' : 'リンクを開く',
      where: en ? 'Open link in' : 'リンクを開く場所',
      url: link.href,
    })
  if (image)
    opening.push({
      label: en ? 'Open image' : '画像を開く',
      where: en ? 'Open image in' : '画像を開く場所',
      url: image.href,
    })
  if (!items.length && !opening.length) return null

  const web = state.prefs.preferredBrowser === 'web'
  const browserTile = { type: 'web', tile }
  const preferred = web ? browserTile : { type: 'preferred' }
  const destinations = [
    web
      ? { label: en ? 'External browser' : '外部ブラウザ', destination: { type: 'external' } }
      : { label: en ? 'Browser tile' : 'ブラウザタイル', destination: browserTile },
    { label: en ? 'New tile' : '新しいタイル', destination: { type: 'adjacent', tile } },
  ]
  for (const { id, title } of state.decks) {
    if (id === deck) continue
    const label = (title || (en ? 'Main deck' : 'メインデッキ')).replaceAll('&', '&&')
    destinations.push({ label, destination: { type: 'deck', id, tile } })
  }
  return { items, opening, preferred, destinations }
}
