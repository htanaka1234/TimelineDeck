import { isHandle, priorQuery, queryUrl } from '@timelinedeck/core/model'
import { createPriorIcon } from '@timelinedeck/dom/prior-icon'

export function priorStyles(enabled: boolean) {
  return [
    '.deck-prior{margin-left:5px;padding:0 4px;border:none;cursor:pointer;color:inherit;background:transparent;font-size:15px;opacity:.6}.deck-prior:hover{color:#1d9bf0;opacity:1}',
    '.deck-prior svg{width:15px;height:15px;vertical-align:middle;pointer-events:none}',
    !enabled ? '.deck-prior{display:none}' : '',
  ].join('\n')
}

export function priorButtons(root: ParentNode, en: boolean, open: (url: string) => void) {
  for (const stamp of root.querySelectorAll('article a[href*="/status/"] time')) {
    const anchor = stamp.closest('a')!
    if (anchor.nextElementSibling?.classList.contains('deck-prior')) continue
    if (!isHandle(anchor.pathname.split('/')[1]) || !Date.parse(stamp.getAttribute('datetime') || '')) continue
    const button = document.createElement('button')
    button.className = 'deck-prior'
    button.title = en ? 'Find this author’s earlier posts and reposts' : 'この投稿者の直前のポスト・リポストを検索'
    button.setAttribute('aria-label', button.title)
    button.append(createPriorIcon())
    button.onclick = (e) => {
      e.stopPropagation()
      e.preventDefault()
      // A virtualized row can acquire a new permalink without replacing its controls.
      const link = button.previousElementSibling
      if (!(link instanceof HTMLAnchorElement)) return
      const name = link.pathname.split('/')[1]
      const time = Math.floor(Date.parse(link.querySelector('time')?.dateTime || '') / 1000)
      if (e.isTrusted && isHandle(name) && time) open(queryUrl(priorQuery(name, time), true))
    }
    anchor.after(button)
  }
}
