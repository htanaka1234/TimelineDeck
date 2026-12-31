import { headButton, nearbyHeads, updateHeads, type Head } from '@timelinedeck/core/timeline-heads'
import { ariaShortcuts, shortcutHint, type Shortcuts } from '@timelinedeck/core/shortcuts'

type Jump = 'newerHead' | 'olderHead' | 'top'

function rowKey(row: HTMLElement) {
  if (row.dataset.post) return row.dataset.post
  const time = row.querySelector('time')
  const link = time?.closest('a') || row.querySelector<HTMLAnchorElement>('a[href*="/status/"]')
  const status = link?.pathname.match(/\/status\/(\d+)/)?.[1]
  if (status) return status
  // Some notifications have no permalink. Keep a short fingerprint in
  // memory, without storing text or relative timestamps in the main process.
  const text =
    row.querySelector('[data-testid=tweetText]')?.textContent ??
    row.textContent?.replace(time?.textContent || '', '')
  const key = [row.querySelector('a')?.pathname, time?.dateTime, text?.trim().slice(0, 256)].join('|')
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (Math.imul(hash, 31) + key.charCodeAt(i)) | 0
  return 'row-' + hash
}

function scrollParent(row: HTMLElement | undefined) {
  for (let el = row?.parentElement; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /^(auto|scroll)$/.test(getComputedStyle(el).overflowY)) return el
  }
  return document.scrollingElement!
}

type Options = {
  feed?: HTMLElement
  officialFeed?: boolean
  enabled: () => boolean
  en: () => boolean
  shortcuts?: () => Shortcuts | undefined
  zoom?: () => number
  anchoredTop?: () => number
  save?: (heads: Head[]) => void
  buttons?: (up: boolean, down: boolean) => void
  beforeJump?: (at: number) => void
  afterJump?: () => void
}

export function timelineHeads(options: Options) {
  const { feed } = options
  const parent = feed?.parentElement ?? document.body
  let scroller: Element = feed ?? document.scrollingElement!
  let heads: Head[] = []
  let height = 0
  // The first row's offset at the top, below headers that can exceed a short tile.
  let start: number | undefined
  // A jump to an unmounted post may cause X to measure it again.
  let landing: { id: string; y: number; until: number } | undefined
  let stopSearch: (() => void) | undefined
  const cancel = () => {
    stopSearch?.()
    landing = undefined
  }
  function button(up: boolean) {
    const el = document.createElement('button')
    el.className = up ? 'deck-head-up' : 'deck-head-down'
    el.type = 'button'
    el.style.cssText =
      'display:none;position:' +
      (feed ? 'absolute' : 'fixed') +
      ';left:50%;transform:translateX(-50%);padding:0;place-items:center;box-sizing:border-box;cursor:pointer;border-radius:50%;border:1px solid #c8d6df70;background:#283743d9;color:white;box-shadow:0 1px 4px #0002'
    el.style.zIndex = feed ? '2' : '9998'
    el.style.width = el.style.height = headButton(up).size + 'px'
    const icon = document.createElement('span')
    icon.style.cssText =
      'width:9px;height:9px;box-sizing:border-box;border:solid currentColor;border-width:2px 2px 0 0;transform:translateY(' +
      (up ? '2px) rotate(-45deg)' : '-2px) rotate(135deg)')
    el.append(icon)
    el.onclick = (e) => {
      e.stopPropagation()
      if (e.isTrusted) jump(up ? 'newerHead' : 'olderHead')
    }
    parent.append(el)
    return el
  }
  const up = button(true)
  const down = button(false)
  const max = () => Math.max(0, scroller.scrollHeight - scroller.clientHeight)
  let enabled = false
  function display() {
    const y = scroller.scrollTop
    const targets = enabled ? nearbyHeads(heads, y, max()) : { up: undefined, down: undefined }
    if (targets.up === 0 && y === options.anchoredTop?.() && heads[0]?.y >= y) targets.up = undefined
    for (const [el, at] of [
      [up, targets.up],
      [down, targets.down],
    ] as const) {
      const show = at !== undefined ? 'grid' : 'none'
      if (el.style.display !== show) el.style.display = show
    }
    options.buttons?.(targets.up !== undefined, targets.down !== undefined)
  }
  function scroll(at: number) {
    options.beforeJump?.(at)
    scroller.scrollTo({ top: at, behavior: 'instant' })
    options.afterJump?.()
    display()
  }
  function jump(action: Jump) {
    cancel()
    if (action !== 'top' && !options.enabled()) return
    const rows = refresh()
    const { up, down } = nearbyHeads(heads, scroller.scrollTop, max())
    const target = action === 'top' ? 0 : action === 'newerHead' ? up : down
    if (target === undefined) return
    const mark = target && heads.slice(1).find((h) => Math.min(h.y, max()) === target)
    if (mark && !feed && !rows?.some((row) => row.id === mark.id)) {
      return search(mark.id, target)
    }
    landing = mark ? { id: mark.id, y: target, until: performance.now() + 1200 } : undefined
    scroll(target)
  }
  async function search(id: string, estimate: number) {
    const style = document.createElement('style')
    style.textContent = `
      ::view-transition-old(root) { animation-duration: 2s; animation-timing-function: step-end }
      ::view-transition-new(root) { display: none }
    `
    document.head.append(style)
    const cover = document.startViewTransition?.()
    const stop = () => {
      stopSearch = undefined
      cover?.skipTransition()
      style.remove()
    }
    stopSearch = stop
    await cover?.ready.catch(() => {})
    if (stopSearch !== stop) return
    const pending = { id, y: estimate, until: performance.now() + 1200 }
    landing = pending
    scroll(estimate)
    let above = estimate
    let below = estimate
    while (stopSearch === stop) {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (stopSearch !== stop) return
      refresh()
      if (stopSearch !== stop) return
      if (performance.now() >= pending.until) {
        cancel()
        return scroll(estimate)
      }
      const step = Math.min(scroller.clientHeight, window.innerHeight) * 0.8
      // Reflow can move the row either way. Stay outside the guest's top 5px.
      const bottom = max()
      if (above > 6 && (below >= bottom || estimate - above < below - estimate)) {
        above = Math.max(6, above - step)
        pending.y = above
      } else if (below < bottom) {
        below = Math.min(bottom, below + step)
        pending.y = below
      } else continue
      scroll(pending.y)
    }
  }
  // The shared feed can replace several rows and fire scrollend in one
  // frame. Measure their final layout once. Jumps still read synchronously.
  let frame: number | undefined
  function schedule() {
    if (!options.officialFeed || landing || document.hidden) return refresh()
    if (frame === undefined)
      frame = requestAnimationFrame(() => {
        frame = undefined
        refresh()
      })
  }
  function refresh() {
    if (frame !== undefined) {
      cancelAnimationFrame(frame)
      frame = undefined
    }
    enabled = options.enabled()
    if (!enabled) {
      cancel()
      return display()
    }
    const en = options.en()
    const zoom = options.zoom?.() ?? 1
    up.style.top = headButton(true, zoom).inset + 'px'
    down.style.bottom = headButton(false, zoom).inset + 'px'
    const shortcuts = options.shortcuts?.()
    for (const [el, label, action] of [
      [up, en ? 'Newer timeline start' : '次の先頭へ', 'newerHead'],
      [down, en ? 'Older timeline start' : '前の先頭へ', 'olderHead'],
    ] as const) {
      const hint = shortcutHint(action, shortcuts)
      const title = label + (hint && ` (${hint})`)
      if (el.title !== title) {
        el.setAttribute('aria-label', label)
        el.title = title
        const keys = ariaShortcuts(action, shortcuts)
        if (keys) el.setAttribute('aria-keyshortcuts', keys)
        else el.removeAttribute('aria-keyshortcuts')
      }
    }
    const root =
      feed ??
      document.querySelector('[data-testid=primaryColumn]') ??
      document.querySelector('main') ??
      document.body
    const elements = Array.from(
      root.querySelectorAll<HTMLElement>(
        feed && !options.officialFeed ? '[data-post]' : 'article, [data-testid=notification]',
      ),
    )
    const rows: Head[] = []
    const first = elements[0]
    scroller = feed ?? scrollParent(first)
    const y = scroller.scrollTop
    const offset = y - (scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top)
    for (const el of elements) {
      if (el.closest('[role=dialog], [data-testid=sidebarColumn], [data-deck-filter=hide]')) continue
      if (el.closest('[data-deck-filter=pending]')) {
        if (!rows.length) return display()
        continue
      }
      const rect = el.getBoundingClientRect()
      if (!rect.height) continue
      rows.push({ id: rowKey(el), y: Math.round(rect.top + offset) })
    }
    if (rows.length) {
      // Measure the tile in the same CSS pixels as the rows, including X zoom.
      const viewport = Math.min(scroller.clientHeight, window.innerHeight)
      // A wheel pull or a click on "Show posts" can leave the viewport on
      // the old author while the top of the document has already changed.
      const top =
        y <= 1 ||
        Math.abs(rows[0].y) <= 1 ||
        (scroller === document.scrollingElement && y === options.anchoredTop?.())
      // After a long jump to the top, X keeps the old middle rows mounted for a
      // few frames. Do not save one of them as the live start.
      const atTop =
        top && (rows[0].id === heads[0]?.id || rows[0].y < viewport + (start ?? heads[0]?.y ?? Infinity))
      const next = updateHeads(heads, rows, atTop, height ? scroller.scrollHeight - height : 0, viewport)
      if (atTop) start = rows[0].y
      if (top) height = scroller.scrollHeight
      if (
        next.length !== heads.length ||
        next.some((item, i) => heads[i].id !== item.id || heads[i].y !== item.y)
      ) {
        heads = next
        options.save?.(heads)
      }
    }
    const pending = landing
    if (pending) {
      // X scrolls by itself while it measures the new rows, so keep correcting.
      // The guest cancels the landing on any input from the reader.
      const moved = feed && Math.abs(y - pending.y) > 1
      if (!stopSearch && (performance.now() > pending.until || moved)) cancel()
      else {
        const target = rows.find((row) => row.id === pending.id)
        if (target) stopSearch?.()
        if (target && Math.abs(y - Math.min(target.y, max())) > 1) {
          pending.y = Math.min(target.y, max())
          return scroll(pending.y)
        }
      }
    }
    display()
    return rows
  }
  // Scroll handlers only compare the four cached positions. Re-measure rows
  // on content changes, after scrolling, and immediately before a jump.
  const source = feed ?? document
  source.addEventListener('scroll', display, true)
  source.addEventListener('scrollend', schedule, true)
  window.addEventListener('resize', schedule)
  return {
    refresh: schedule,
    jump,
    cancel,
    restore(saved: Head[]) {
      heads = saved
      height = 0
      start = undefined
      cancel()
      display()
    },
    dispose() {
      cancel()
      if (frame !== undefined) cancelAnimationFrame(frame)
      source.removeEventListener('scroll', display, true)
      source.removeEventListener('scrollend', schedule, true)
      window.removeEventListener('resize', schedule)
      up.remove()
      down.remove()
    },
  }
}
