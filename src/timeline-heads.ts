// A tile keeps its live first row and up to three saved starts.
// Only row identifiers and document coordinates cross a native page swap.
export type Head = { id: string; y: number }
type Jump = 'newerHead' | 'olderHead' | 'top'

export function updateHeads(previous: Head[], rows: Head[], atTop: boolean, growth: number, tileHeight: number) {
  if (!rows.length) return previous
  const first = rows[0]
  const changed = atTop && first.id !== previous[0]?.id
  // Virtualized rows outside the mounted range move with the nearest known
  // anchor. A whole new viewport may leave only the change in document height.
  let shift = changed ? Math.max(0, growth) : 0
  const next = previous.map((mark) => {
    const row = rows.find((item) => item.id === mark.id)
    if (row) {
      shift = row.y - mark.y
      return row
    }
    return { id: mark.id, y: mark.y + shift }
  })
  if (!changed) return next
  // Compare the outgoing start with the last *saved* start, after both
  // have moved. Small batches accumulate against the same older anchor.
  const [outgoing, ...older] = next
  const saved = older.filter((mark) => mark.id !== first.id)
  if (outgoing && (!saved.length || saved[0].y - outgoing.y >= tileHeight)) saved.unshift(outgoing)
  return [first, ...saved.slice(0, 3)]
}

export function nearbyHeads(heads: Head[], y: number, max: number) {
  let up = y > 1 ? 0 : undefined
  let down: number | undefined
  // The live start is always zero, even with a composer above the first post.
  for (let i = 1; i < heads.length; i++) {
    const at = Math.min(heads[i].y, max)
    if (at < 0) continue
    if (at < y - 1 && (up === undefined || at > up)) up = at
    if (at > y + 1 && (down === undefined || at < down)) down = at
  }
  return { up, down }
}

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
  enabled: () => boolean
  en: () => boolean
  zoom?: () => number
  anchoredTop?: () => number
  save?: (heads: Head[]) => void
  buttons?: (up: boolean, down: boolean) => void
  beforeJump?: (at: number) => void
  afterJump?: () => void
}

// The native first-click check and the DOM buttons share CSS-pixel geometry.
export function headButton(up: boolean, zoom = 1) {
  // Keep the upper button inside the first 32px of the author row. Both
  // centers move down by 3px without extending into the bottom scrollbar.
  return { size: 24, inset: up ? 8 : Math.max(16 / zoom, 14) }
}

// Leave a clear approach to the button from the edge of the column. This
// padding suppresses hover reveals only. It never makes the button clickable.
export function nearHeadButton(x: number, width: number, zoom = 1) {
  return Math.abs(x - width / 2) <= (headButton(true).size * zoom) / 2 + 10
}

export function timelineHeads(options: Options) {
  const { feed } = options
  const parent = feed?.parentElement ?? document.body
  let scroller: Element = feed ?? document.scrollingElement!
  let heads: Head[] = []
  let height = 0
  // A jump to an unmounted post may cause X to measure it again.
  let landing: { id: string; y: number; until: number } | undefined
  const cancel = () => {
    landing = undefined
  }
  function button(up: boolean) {
    const el = document.createElement('button')
    el.className = up ? 'deck-head-up' : 'deck-head-down'
    el.type = 'button'
    el.setAttribute('aria-keyshortcuts', 'Control+Shift+' + (up ? 'ArrowUp' : 'ArrowDown'))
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
    const targets = enabled ? nearbyHeads(heads, scroller.scrollTop, max()) : { up: undefined, down: undefined }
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
    if (action !== 'top' && !options.enabled()) return
    refresh()
    const { up, down } = nearbyHeads(heads, scroller.scrollTop, max())
    const target = action === 'top' ? 0 : action === 'newerHead' ? up : down
    if (target === undefined) return
    const mark = target && heads.slice(1).find((h) => Math.min(h.y, max()) === target)
    landing = mark ? { id: mark.id, y: target, until: performance.now() + 1200 } : undefined
    scroll(target)
  }
  function refresh() {
    enabled = options.enabled()
    if (!enabled) return display()
    const en = options.en()
    const zoom = options.zoom?.() ?? 1
    up.style.top = headButton(true, zoom).inset + 'px'
    down.style.bottom = headButton(false, zoom).inset + 'px'
    for (const [el, label, key] of [
      [up, en ? 'Newer timeline start' : '次の先頭へ', '↑'],
      [down, en ? 'Older timeline start' : '前の先頭へ', '↓'],
    ] as const) {
      if (el.getAttribute('aria-label') !== label) {
        el.setAttribute('aria-label', label)
        el.title = label + ' (Ctrl+Shift+' + key + ')'
      }
    }
    const root =
      feed ??
      document.querySelector('[data-testid=primaryColumn]') ??
      document.querySelector('main') ??
      document.body
    const elements = Array.from(
      root.querySelectorAll<HTMLElement>(feed ? '[data-post]' : 'article, [data-testid=notification]'),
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
      const atTop =
        y <= 1 ||
        Math.abs(rows[0].y) <= 1 ||
        (scroller === document.scrollingElement && y === options.anchoredTop?.())
      const next = updateHeads(heads, rows, atTop, height ? scroller.scrollHeight - height : 0, viewport)
      if (atTop) height = scroller.scrollHeight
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
      if (performance.now() > pending.until || Math.abs(y - pending.y) > 1) cancel()
      else {
        const target = rows.find((row) => row.id === pending.id)
        if (target && Math.abs(y - Math.min(target.y, max())) > 1) {
          pending.y = Math.min(target.y, max())
          return scroll(pending.y)
        }
      }
    }
    display()
  }
  // Scroll handlers only compare the four cached positions. Re-measure rows
  // on content changes, after scrolling, and immediately before a jump.
  const source = feed ?? document
  source.addEventListener('scroll', display, true)
  source.addEventListener('scrollend', refresh, true)
  window.addEventListener('resize', refresh)
  return {
    refresh,
    jump,
    cancel,
    restore(saved: Head[]) {
      heads = saved
      height = 0
      cancel()
      display()
    },
    dispose() {
      source.removeEventListener('scroll', display, true)
      source.removeEventListener('scrollend', refresh, true)
      window.removeEventListener('resize', refresh)
      up.remove()
      down.remove()
    },
  }
}
