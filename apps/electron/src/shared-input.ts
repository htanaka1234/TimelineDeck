import { sharedPosts } from '@timelinedeck/guest/shared-posts'
import { ipcRenderer } from 'electron'
import { keyAction, browserCommand, type Shortcuts } from '@timelinedeck/core/shortcuts'

// Isolated preload. Never expose keyboard commands or an IPC bridge to page scripts.
const guest = sharedPosts(
  (authors) => ipcRenderer.send('shared-input', 0, 'regions', authors),
  (i, type, value) => ipcRenderer.send('shared-input', i, type, value),
  (media) => ipcRenderer.invoke('save-media', media.format, 'url' in media ? media.url : media.bytes),
  () => ipcRenderer.invoke('shared-quote'),
)
ipcRenderer.on('shared-posts', (_, settings) => guest.configure(settings))
ipcRenderer.on('author-regions', (_, results) => guest.regions(results))
ipcRenderer.on('profile-preview', (_, handle, data) => guest.preview.fill(handle, data))
ipcRenderer.on('command', (_, action) => guest.menu(action === 'menu-open'))
let shortcuts: Shortcuts | undefined
let onScroll = true
let current = 0
const tiles = () => document.querySelectorAll<HTMLElement>('[data-shared-tile]')
// The rectangular native surface can also cover a stack divider or the
// address bar above a web guest. Forward only real input in those cutouts.
let gapDrag = false
function gap(e: MouseEvent) {
  return (
    e.isTrusted &&
    tiles().length &&
    !document.getElementById('deck-media') &&
    e.target instanceof Element &&
    !e.target.closest('[data-shared-tile], [role=dialog], .deck-profile, [data-deck-detail], [data-deck-acquire]')
  )
}
for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
  window.addEventListener(
    name,
    (e) => {
      if (!e.isTrusted || (!gapDrag && !gap(e))) return
      if (name === 'pointerdown') {
        if (e.button !== 0) return
        gapDrag = true
        ;(e.target as Element).setPointerCapture(e.pointerId)
      }
      if (name === 'pointerup' || name === 'pointercancel') gapDrag = false
      ipcRenderer.send('shared-input', 0, 'gap', [name, e.clientX, e.clientY])
      if (name !== 'pointermove') e.preventDefault()
    },
    true,
  )
}
function select(target: EventTarget | null) {
  if (!(target instanceof Element)) return
  const tile = target.closest<HTMLElement>('[data-shared-tile]')
  if (!tile) return
  current = Number(tile.dataset.sharedTile)
  ipcRenderer.send('shared-input', current, 'focus')
}
ipcRenderer.on('shared-settings', (_, keys, activate, [left, width]) => {
  document.documentElement.style.setProperty('--deck-left', left + 'px')
  document.documentElement.style.setProperty('--deck-width', width + 'px')
  shortcuts = keys
  onScroll = activate
})
window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.isTrusted) select(e.target)
  },
  true,
)
window.addEventListener(
  'wheel',
  (e) => {
    if (!e.isTrusted || e.ctrlKey || e.metaKey) return
    if (gap(e)) {
      ipcRenderer.send('shared-input', 0, 'gap', ['wheel', e.clientX, e.clientY, e.deltaX, e.deltaY])
      e.preventDefault()
      return
    }
    if (
      document.getElementById('deck-media') ||
      (e.target instanceof Element && e.target.closest('.deck-profile'))
    )
      return
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      ipcRenderer.send('shared-input', current, 'wheel', String(e.deltaX || e.deltaY))
      e.preventDefault()
    } else if (onScroll) select(e.target)
  },
  { capture: true, passive: false },
)
window.addEventListener(
  'keydown',
  (e) => {
    if (!e.isTrusted || !tiles().length) return
    const editing =
      e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.matches('input,textarea,select'))
    const action = keyAction(e, editing, shortcuts)
    if (!action) {
      if (!editing && browserCommand(e)) e.preventDefault()
      return
    }
    if (action === 'escape' && guest.escape()) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    if (document.getElementById('deck-media') || (action === 'escape' && document.querySelector('[role=dialog]')))
      return
    e.preventDefault()
    e.stopImmediatePropagation()
    ipcRenderer.send('shared-input', current, 'key', action)
  },
  true,
)

const selected = new WeakMap<Element, HTMLElement>()
ipcRenderer.on('shared-command', (_, i: number, action: string) => {
  if (action === 'escape') return void guest.escape()
  const tile = tiles()[i]
  const c = tile?.querySelector<HTMLElement>('.col')
  if (!c) return
  if (action === 'focus') {
    current = i
    c.tabIndex = -1
    c.focus({ preventScroll: true })
    return
  }
  if (action === 'top' || action === 'newerHead' || action === 'olderHead') return guest.jump(i, action)
  if (action === 'bottom') {
    selected.get(c)?.style.removeProperty('outline')
    selected.delete(c)
    c.scrollTo({ top: c.scrollHeight, behavior: 'instant' })
    return
  }
  const posts = [...c.querySelectorAll<HTMLElement>('article')].filter(
    (post) => !post.closest('[data-deck-filter]'),
  )
  let old = selected.get(c)
  const bounds = c.getBoundingClientRect()
  const visible = (el: HTMLElement) => {
    const box = el.getBoundingClientRect()
    return box.bottom > bounds.top && box.top < bounds.bottom
  }
  if (action === 'previous' || action === 'next') {
    const step = action === 'next' ? 1 : -1
    const index = old && posts.includes(old) && visible(old) ? posts.indexOf(old) + step : posts.findIndex(visible)
    const post = posts[Math.min(posts.length - 1, Math.max(0, index))]
    if (!post) return
    old?.style.removeProperty('outline')
    selected.set(c, post)
    post.style.outline = '2px solid #1d9bf0'
    post.scrollIntoView({ block: 'nearest' })
    return
  }
  const target =
    action === 'like'
      ? 'like unlike'
      : action === 'repost'
        ? 'retweet unretweet'
        : action === 'bookmark'
          ? 'bookmark removeBookmark'
          : ''
  if (target && (!old || !posts.includes(old) || !visible(old))) {
    old?.style.removeProperty('outline')
    old = posts.find(visible)
    if (old) {
      selected.set(c, old)
      old.style.outline = '2px solid #1d9bf0'
    }
  }
  if (target && old) {
    old
      .querySelector<HTMLElement>(
        target
          .split(' ')
          .map((id) => '[data-testid="' + id + '"]')
          .join(','),
      )
      ?.click()
  }
})
