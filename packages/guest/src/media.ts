import { maxMediaBytes, type SaveMedia } from '@timelinedeck/core/media'
import type { GuestHost } from '@timelinedeck/core/layout'
import { postUrl } from '@timelinedeck/core/model'
import { postScope } from './post-layout'

let dismiss: (() => void) | undefined
export function closeMedia() {
  if (!dismiss) return false
  dismiss()
  return true
}
function control(name: string) {
  const button = document.createElement('button')
  button.type = 'button'
  button.title = name
  button.textContent = name
  button.style.cssText =
    'font:600 14px system-ui;cursor:pointer;color:white;background:#141820dc;border:1px solid #ffffff55;border-radius:30px;padding:8px 16px;z-index:2'
  return button
}
// A glyph's baseline and side bearings vary with the system font. These
// paths are symmetric around (12,12), including the chevrons' tips.
function iconControl(label: string, path: string, diameter: number, size: number) {
  const button = control(label)
  button.setAttribute('aria-label', label)
  button.style.cssText += `;display:grid;place-items:center;box-sizing:border-box;padding:0;width:${diameter}px;height:${diameter}px`
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.style.cssText = `display:block;pointer-events:none;width:${size}px;height:${size}px`
  const shape = document.createElementNS(ns, 'path')
  shape.setAttribute('d', path)
  shape.setAttribute('fill', 'none')
  shape.setAttribute('stroke', 'currentColor')
  shape.setAttribute('stroke-width', '2')
  shape.setAttribute('stroke-linecap', 'round')
  shape.setAttribute('stroke-linejoin', 'round')
  svg.append(shape)
  button.replaceChildren(svg)
  return button
}
async function videoData(video: HTMLVideoElement) {
  const v = video as HTMLVideoElement & { captureStream(): MediaStream }
  if (!isFinite(v.duration) || v.duration > 600 || !MediaRecorder.isTypeSupported('video/mp4')) throw Error()
  const before = v.currentTime
  const wasPaused = v.paused
  const loop = v.loop
  v.loop = false
  try {
    v.currentTime = 0
    await v.play()
    const recorder = new MediaRecorder(v.captureStream(), { mimeType: 'video/mp4' })
    const chunks: Blob[] = []
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      let bytes = 0
      const stop = () => {
        if (recorder.state !== 'inactive') recorder.stop()
      }
      const timer = setTimeout(
        () => {
          reject()
          stop()
        },
        (v.duration + 30) * 1000,
      )
      v.addEventListener('ended', stop, { once: true })
      recorder.ondataavailable = (e) => {
        bytes += e.data.size
        if (bytes > maxMediaBytes) {
          reject()
          stop()
        } else chunks.push(e.data)
      }
      recorder.onerror = () => reject()
      recorder.onstop = () => {
        clearTimeout(timer)
        v.removeEventListener('ended', stop)
        resolve(new Blob(chunks, { type: 'video/mp4' }).arrayBuffer())
      }
      recorder.start(1000)
    })
  } finally {
    v.loop = loop
    v.currentTime = before
    if (wasPaused) v.pause()
  }
}

const player = '[data-testid=videoComponent],[data-testid=videoPlayer]'
const attachment = player + ',[data-testid=tweetPhoto]'
const photo =
  'article [data-testid=tweetPhoto]:not([role=dialog] *, [data-testid=videoPlayer] *, [data-testid=videoComponent] *, :has(video, [data-testid=videoPlayer], [data-testid=videoComponent], img[src*="video_thumb/"]))'

// X puts its edit button beside the photo link at z-index 999. Let the
// enlarge button share that stacking context, including when blur is on.
const editor = ':is([aria-label="画像を編集"], [aria-label="Edit image" i], a[href^="/i/grok-redirect"])'
export const enlargePhotos = `
  article:has(${editor}) :is(a,div):has(.deck-enlarge-photo):not(:has(${editor})) {
    z-index:auto!important
  }
  article:has(${editor}) [data-testid=tweetPhoto]:has(> .deck-enlarge-photo) {
    contain:none!important; transform:none!important; filter:none!important
  }`

// Use an overlay so CSS background images and ordinary img elements are
// blurred together, without blurring the controls or the separate gallery.
export const blurPhotos = `
  ${photo} { contain:paint; overflow:hidden!important }
  ${photo}::after {
    content:"";position:absolute;inset:0;pointer-events:none;z-index:3;
    backdrop-filter:blur(14px);background:rgba(127,127,127,.06)
  }`

// A wide row already accounts for the avatar. A nested thumbnail must use
// the width of its own parent, without inheriting that adjustment again.
export const compactMedia = `
  [data-deck-shrink=stack], [data-deck-shrink=card] {
    flex-direction:column!important; flex-wrap:nowrap!important; grid-template-columns:minmax(0,1fr)!important
  }
  [data-deck-shrink=card] {
    display:flex!important; align-items:stretch!important; height:auto!important; row-gap:4px
  }
  [data-deck-shrink=card] > * { min-width:0!important; flex:none!important }
  [data-deck-shrink=card] > :not([data-deck-shrink=single]) { width:100%!important; max-width:100%!important }
  [data-deck-shrink=single] {
    box-sizing:border-box!important; width:50%!important; max-width:none!important; min-width:0!important;
    margin-inline:auto!important; align-self:center!important; float:none!important; clear:both!important
  }
  a[data-deck-shrink=single] { display:block!important }
  [data-deck-shrink=single] [data-testid^="card.layout"][data-testid$=".media"] {
    width:100%!important; max-width:100%!important
  }
  [data-deck-shrink=single][data-deck-wide] {
    width:calc((100% + var(--deck-indent)) / 2)!important;
    margin-left:calc((100% + var(--deck-indent)) / 4 - var(--deck-indent))!important;
    margin-right:calc((100% + var(--deck-indent)) / 4)!important
  }
  [data-deck-shrink^=strip]:not([data-deck-filter]) {
    --deck-tile:calc((100% - 12px) / 3.2);
    container:deck-album / scroll-state;
    display:flex!important; flex-flow:row nowrap!important; align-items:start!important; justify-content:flex-start!important;
    box-sizing:border-box!important; gap:4px!important; min-width:0!important; height:auto!important; aspect-ratio:auto!important;
    overflow-x:auto!important; overflow-y:hidden!important; overscroll-behavior-x:contain;
    scrollbar-width:thin!important; scrollbar-color:#87929c80 transparent
  }
  [data-deck-shrink^=strip]:not([data-deck-wide]) { width:100%!important; max-width:100%!important }
  [data-deck-shrink=strip2]:not([data-deck-filter]) { --deck-tile:calc((100% - 4px) / 2) }
  [data-deck-shrink=strip3]:not([data-deck-filter]) { --deck-tile:calc((100% - 8px) / 3) }
  [data-deck-shrink=path] { display:contents!important }
  :is([data-deck-shrink^=strip],[data-deck-shrink=path]) > div:empty:not([data-deck-shrink]) { display:none!important }
  [data-deck-shrink=tile] {
    display:block!important; position:relative!important; inset:auto!important; flex:0 0 var(--deck-tile)!important;
    width:var(--deck-tile)!important; height:auto!important; min-width:0!important; min-height:0!important;
    max-width:none!important; aspect-ratio:1!important; margin:0!important; padding:0!important;
    box-sizing:border-box!important; overflow:hidden!important; border-radius:6px
  }
  [data-deck-shrink=slide] { display:none!important }
  /* Each control overlaps the row by its own width and one flex gap. */
  .deck-slide {
    position:sticky; flex:none; align-self:center; z-index:5!important; pointer-events:auto
  }
  .deck-slide[data-deck-shrink=back] { order:-1; left:2px; margin-right:-28px }
  .deck-slide[data-deck-shrink=forward] { order:1; right:2px; margin-left:-28px }
  @container deck-album not scroll-state(scrollable: left) {
    .deck-slide[data-deck-shrink=back] { display:none!important }
  }
  @container deck-album not scroll-state(scrollable: right) {
    .deck-slide[data-deck-shrink=forward] { display:none!important }
  }
  :is([data-deck-shrink=tile],[data-deck-shrink=single]) .deck-enlarge {
    width:24px!important; height:24px!important; top:2px!important; right:2px!important
  }
  :is([data-deck-shrink=tile],[data-deck-shrink=single]) .deck-enlarge svg {
    width:16px!important; height:16px!important
  }
  [data-deck-shrink=tile] img { width:100%!important; height:100%!important; object-fit:cover!important }`

const body = '[data-testid=tweetText]'
const card = '[data-testid="card.wrapper"]'
const thumbnail = '[data-testid^="card.layout"][data-testid$=".media"]'
const slideLabel =
  /^(?:(?:go to )?(?:next|prev(?:ious)?)(?: (?:slide|photo|image|item))?|scroll (?:left|right)|(?:次|前)(?:へ|の(?:スライド|画像|写真|項目)(?:へ)?)?|(?:左|右)(?:へ|に)(?:スクロール|スライド)?)$/i
const slideId = /^(?:ScrollSnap|Carousel)[-_]?(?:button[-_]?)?(?:next|prev(?:ious)?|left|right)(?:[-_]?button)?$/i
const otherRows = `[data-testid=User-Name],[role=group]:not(:is(${attachment},${card}) *):not(:has(${attachment}))`
// Compact mode flattens X's inner scrolling element with display:contents.
// Its controls still target that element even though the outer row now scrolls.
function slideControl(row: HTMLElement, back: boolean, en: boolean) {
  const label = back ? (en ? 'Previous photo' : '前の画像') : en ? 'Next photo' : '次の画像'
  const button = iconControl(label, back ? 'M15.5 5L8.5 12L15.5 19' : 'M8.5 5L15.5 12L8.5 19', 24, 16)
  button.className = 'deck-slide'
  button.onclick = (event) => {
    event.preventDefault()
    event.stopPropagation()
    const [first, second] = row.querySelectorAll('[data-deck-shrink=tile]')
    if (!second) return
    const step = Math.abs(second.getBoundingClientRect().left - first.getBoundingClientRect().left)
    row.scrollBy({ left: back ? -step : step, behavior: 'instant' })
  }
  row.append(button)
  return button
}

export function shrinkMedia(enabled: boolean, en: boolean, root: ParentNode = document) {
  const old = new Set(root.querySelectorAll('[data-deck-shrink]'))
  function mark(el: HTMLElement, value: string) {
    if (el.dataset.deckShrink !== value) el.dataset.deckShrink = value
    old.delete(el)
  }
  if (enabled) {
    const frames = new Map<HTMLElement, HTMLElement[]>()
    const media = [attachment, card, thumbnail].join(',')
    for (const box of root.querySelectorAll<HTMLElement>(`article :is(${media})`)) {
      if (box.closest('[role=dialog]') || box.parentElement?.closest(media)) continue
      if (box.matches(card) && !box.querySelector(thumbnail + ',img, [role=img], ' + attachment)) continue
      // Fixed-width tiles can share a carousel. Stop only at a separate
      // post, a caption, the author or the action row.
      let frame = box
      for (let el = box.parentElement; el && !el.matches(postScope); el = el.parentElement) {
        if (el.querySelector(body + ',' + otherRows + ',' + postScope)) break
        frame = el
      }
      const group = frames.get(frame)
      if (group) group.push(box)
      else frames.set(frame, [box])
    }
    for (const [frame, boxes] of frames) {
      const prev = frame.previousElementSibling
      if (
        frame.parentElement &&
        prev &&
        !prev.matches(postScope) &&
        (prev.matches(body) || prev.querySelector(body))
      )
        mark(frame.parentElement, 'stack')
      const [first] = boxes
      if (boxes.length > 1 && boxes.every((box) => box.matches('[data-testid=tweetPhoto]') && !isVideo(box))) {
        // Keep the links and their handlers. Only flatten the intermediate
        // positioning boxes that would otherwise recreate X's mosaic.
        mark(frame, boxes.length < 4 ? 'strip' + boxes.length : 'strip')
        for (const control of frame.querySelectorAll<HTMLElement>(
          'button,[role=button],[aria-label],[data-testid^=ScrollSnap i],[data-testid^=Carousel i]',
        )) {
          if (control.classList.contains('deck-slide')) continue
          const label = control.getAttribute('aria-label') || control.getAttribute('title')
          if (!slideId.test(control.dataset.testid ?? '') && !slideLabel.test(label?.trim() ?? '')) continue
          const button = control.closest<HTMLElement>('button,[role=button]') ?? control
          if (frame.contains(button) && !button.closest(attachment) && !button.querySelector(attachment))
            mark(button, 'slide')
        }
        for (const tile of boxes) {
          mark(tile, 'tile')
          for (let el = tile.parentElement; el && el !== frame; el = el.parentElement) mark(el, 'path')
        }
        for (const direction of ['back', 'forward']) {
          const button = frame.querySelector<HTMLElement>(`:scope > .deck-slide[data-deck-shrink=${direction}]`)
          mark(button ?? slideControl(frame, direction === 'back', en), direction)
        }
        continue
      }
      if (first.matches(card)) {
        let preview = first.querySelector<HTMLElement>(thumbnail)
        const details = first.querySelector('[data-testid^="card.layout"][data-testid$=".detail"]')
        if (preview && details && !preview.contains(details)) {
          // Some cards wrap the thumbnail in its own link.
          while (preview.parentElement && !preview.parentElement.contains(details)) preview = preview.parentElement
          if (preview.parentElement) {
            mark(preview.parentElement, 'card')
            mark(preview, 'single')
            continue
          }
        }
      }
      // A fixed-width parent is the available row, not part of its thumbnail.
      let single = first
      while (single !== frame && single.parentElement && !single.parentElement.style.width.endsWith('px'))
        single = single.parentElement
      mark(single, 'single')
    }
  }
  for (const el of old) {
    if (el.classList.contains('deck-slide')) el.remove()
    else el.removeAttribute('data-deck-shrink')
  }
}
const playButton =
  '[data-testid=playButton],[aria-label="Play"],[aria-label="Play video"],[aria-label="動画を再生"],[aria-label="再生"],[aria-label="再生する"]'
const poster = 'img[src*="video_thumb/"],[style*="video_thumb/"]'
function isVideo(box: HTMLElement) {
  return box.matches(player) || !!box.querySelector(player + ',video,' + poster) || !!playControl(box)
}
function playable(box: HTMLElement) {
  const local = Array.from(box.querySelectorAll('video'))
  // In compact quotes the player can be mounted next to the poster.
  const scope = box.closest(postScope)
  if (!local.length && scope && !scope.matches('article')) {
    const siblings = Array.from(scope.querySelectorAll('video')).filter((v) => v.closest(postScope) === scope)
    if (siblings.length === 1 && attachments(scope).filter(isVideo).length === 1) local.push(siblings[0])
  }
  return local.find(
    (v) =>
      !v.error &&
      (v.srcObject ||
        v.getAttribute('src') ||
        v.querySelector('source[src]') ||
        (v.currentSrc && v.readyState > 0)),
  )
}

// A later attachment can be just a poster. X may mount its Play control
// asynchronously and replace the whole component, including the clicked button.
function startPlayer(find: () => HTMLElement | undefined, signal: AbortSignal, openQuote?: () => void) {
  return new Promise<HTMLVideoElement | undefined>((resolve) => {
    let activated: HTMLElement | undefined
    const clicked = new Set<HTMLElement>()
    const started = performance.now()
    const finish = (video?: HTMLVideoElement) => {
      clearInterval(poll)
      clearTimeout(timeout)
      signal.removeEventListener('abort', cancel)
      resolve(video)
    }
    const cancel = () => finish()
    const check = () => {
      const box = find()
      if (!box) return
      const video = playable(box)
      if (video) return finish(video)
      if (activated !== box) {
        activated = box
        box.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))
        box.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      }
      const play = playControl(box)
      if (play && !clicked.has(play) && !play.matches(':disabled, [aria-disabled=true]')) {
        clicked.add(play)
        play.click()
      } else if (openQuote && performance.now() - started >= (clicked.size ? 2200 : 650)) {
        openQuote()
        openQuote = undefined
      }
    }
    // srcObject changes do not notify MutationObserver.
    const poll = setInterval(check, 100)
    const timeout = setTimeout(cancel, 10000)
    signal.addEventListener('abort', cancel, { once: true })
    check()
  })
}

// Reparenting a video can make its owner tear down the MediaSource. Use the
// browser's top layer to escape the post's clipping without moving the player.
function enlargePlayer(
  video: HTMLVideoElement,
  layer: HTMLElement,
  status: HTMLElement,
  signal: AbortSignal,
  en: boolean,
) {
  const style = video.style.cssText
  const controls = video.controls
  const popover = video.popover
  const paused = video.paused
  const background = layer.style.background
  video.popover = 'manual'
  video.controls = true
  video.style.cssText =
    'display:block;position:fixed;inset:0;margin:0;padding:0;border:0;width:100%;height:100%;max-width:none;max-height:none;object-fit:contain;visibility:visible;opacity:1;pointer-events:auto;background:#06090d'
  video.showPopover()
  layer.popover = 'manual'
  layer.style.background = 'transparent'
  layer.style.pointerEvents = 'none'
  layer.showPopover()
  video.addEventListener('wheel', (e) => e.preventDefault(), { passive: false, signal })
  video.addEventListener('click', (e) => e.stopPropagation(), { signal })
  const ready = () => {
    status.textContent = ''
  }
  const failed = () => {
    status.textContent = en ? 'Video unavailable' : '動画を再生できませんでした'
  }
  video.addEventListener('loadeddata', ready, { signal })
  video.addEventListener('playing', ready, { signal })
  video.addEventListener('error', failed, { signal })
  if (video.error) failed()
  else if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) ready()
  if (!video.error && video.paused) {
    void video.play().catch(() => {
      if (signal.aborted) return
      if (video.error) failed()
      else status.textContent = en ? 'Press Play to start' : '再生ボタンを押してください'
    })
  }
  return (leaving: boolean) => {
    if (leaving || paused) video.pause()
    if (video.matches(':popover-open')) video.hidePopover()
    video.popover = popover
    video.controls = controls
    video.style.cssText = style
    if (layer.matches(':popover-open')) layer.hidePopover()
    layer.popover = null
    layer.style.background = background
    layer.style.pointerEvents = ''
  }
}

function saveControls(
  bar: HTMLElement,
  media: HTMLVideoElement | HTMLImageElement,
  en: boolean,
  saveMedia: SaveMedia,
) {
  const video = media instanceof HTMLVideoElement ? media : null
  const addSave = (frame: boolean) => {
    const record = !!video && !frame && (!!video.srcObject || (video.currentSrc || video.src).startsWith('blob:'))
    const save = control(
      frame
        ? en
          ? 'Save frame'
          : '今の 1 コマを保存'
        : record
          ? en
            ? 'Record MP4'
            : '再生して MP4 保存'
          : en
            ? 'Download'
            : 'ダウンロード',
    )
    const label = save.textContent
    save.onclick = async (event) => {
      if (!event.isTrusted || save.disabled) return
      save.disabled = true
      save.textContent = en ? 'Saving…' : '保存中…'
      try {
        let bytes: ArrayBuffer | undefined
        if (frame && video) {
          const c = document.createElement('canvas')
          c.width = video.videoWidth
          c.height = video.videoHeight
          c.getContext('2d')!.drawImage(video, 0, 0)
          const png = await new Promise<Blob | null>((res) => c.toBlob(res))
          bytes = await png!.arrayBuffer()
        } else if (record) bytes = await videoData(video!)
        const result = await saveMedia(
          bytes
            ? { format: frame ? 'png' : 'mp4', bytes }
            : { format: video ? 'mp4' : 'image', url: media.currentSrc || media.src },
        )
        if (result === 'error') throw Error()
        save.textContent = result === 'ok' ? (en ? 'Saved' : '保存しました') : label
      } catch {
        save.textContent = en ? 'Save failed' : '保存できません'
      } finally {
        setTimeout(() => {
          save.disabled = false
          save.textContent = label
        }, 2600)
      }
    }
    bar.append(save)
  }
  addSave(false)
  if (video) addSave(true)
}

// An overlay Play button can be a sibling of the poster. Never activate
// controls from a different attachment or an embedded quote.
function playControl(box: HTMLElement) {
  const direct = box.matches(playButton) ? box : box.querySelector<HTMLElement>(playButton)
  if (direct) return direct
  for (let parent = box.parentElement; parent; parent = parent.parentElement) {
    if (Array.from(parent.querySelectorAll(attachment)).some((other) => !box.contains(other))) break
    const button = parent.querySelector<HTMLElement>(playButton)
    if (button && button.closest(postScope) === box.closest(postScope)) return button
    if (parent.matches(postScope)) break
  }
}
function supported(box: HTMLElement) {
  return (
    !box.parentElement?.closest(attachment) &&
    (isVideo(box) ? !!box.querySelector('video,' + poster) || !!playControl(box) : !!box.querySelector('img'))
  )
}
function attachments(scope: Element) {
  return Array.from(scope.querySelectorAll<HTMLElement>(attachment)).filter(
    (box) => box.closest(postScope) === scope && supported(box),
  )
}

function statusLink(scope: Element) {
  return Array.from(scope.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')).find(
    (a) => a.closest(postScope) === scope && !a.closest(body) && a.querySelector('time') && postUrl(a.href),
  )
}
function statusId(url: string) {
  return postUrl(url).split('/').pop()
}
function articleFor(id: string | undefined, root: ParentNode = document) {
  if (!id) return
  return Array.from(root.querySelectorAll('article')).find((el) => statusId(statusLink(el)?.href ?? '') === id)
}
// A quote may be a link with only a poster, not a nested player. Let X
// handle its own link in the existing session, underneath the opaque gallery.
// Do not follow arbitrary links in the text, navigate a second time or go
// back if the user has since navigated away.
function quoteSource(scope: Element, outer: Element) {
  let origin = location.href
  const historyIndex = () => window.navigation?.currentEntry?.index ?? history.length
  let initial = historyIndex()
  const root = statusId(statusLink(outer)?.href ?? '')
  const quoted = statusId(statusLink(scope)?.href ?? '')
  const quotes = (article: Element) =>
    Array.from(article.querySelectorAll(postScope)).filter((el) => attachments(el).length)
  const index = quotes(outer).indexOf(scope)
  const column = outer.closest('[data-shared-tile]') ?? document
  const original = () => (outer.isConnected ? outer : articleFor(root, column))
  function live() {
    if (scope.isConnected) return scope
    const article = original()
    if (!article) return
    const candidates = quotes(article)
    return quoted ? candidates.find((el) => statusId(statusLink(el)?.href ?? '') === quoted) : candidates[index]
  }
  let opened = false
  const detail = () => {
    if (location.href === origin) return
    const id = statusId(location.href)
    if (id && id !== root && (!quoted || id === quoted)) return id
  }
  return {
    current() {
      if (!opened || location.href === origin) return live()
      return articleFor(detail(), document.querySelector('[data-deck-detail]') ?? document)
    },
    open() {
      const quote = live()
      if (opened || !quote) return
      if (column !== document) {
        origin = location.href
        initial = historyIndex()
      }
      if (location.href !== origin) return
      const target = quote.closest<HTMLElement>('div[role=link]') ?? statusLink(quote)
      if (!target || !target.closest('article')) return
      opened = true
      // Let X's delegated click handler run, but never replace the document
      // with a full page load if the SPA handler is missing.
      const preventLoad = (event: MouseEvent) => event.preventDefault()
      window.addEventListener('click', preventLoad, { once: true })
      target.click()
      window.removeEventListener('click', preventLoad)
    },
    async restore() {
      if (!opened || !detail() || historyIndex() !== initial + 1) return
      history.back()
      const until = performance.now() + 1800
      while ((location.href !== origin || !original()) && performance.now() < until)
        await new Promise((resolve) => setTimeout(resolve, 40))
    },
  }
}

export type GalleryHost = Pick<GuestHost, 'send' | 'saveMedia'> & { prepareQuote?: () => Promise<boolean> }
type Expand = (open: boolean, post: HTMLElement) => void
export function openGallery(box: HTMLElement, en: boolean, download: boolean, expand: Expand, host: GalleryHost) {
  const scope = box.closest(postScope)
  if (!scope || dismiss) return
  const column = box.closest('[data-shared-tile]') ?? document
  const items = attachments(scope)
  const permalink = statusId(statusLink(scope)?.href ?? '')
  const outer = scope.parentElement?.closest('article')
  const quote = outer ? quoteSource(scope, outer) : undefined
  const videos = items.map(isVideo)
  function findItem(at: number) {
    const original = items[at]
    if (!quote && original.isConnected) return original
    // Reflow on expansion can remount all the media or even the post.
    const post = quote ? quote.current() : scope?.isConnected ? scope : articleFor(permalink, column)
    if (!post) return
    const live = attachments(post)
    if (live.length === items.length && isVideo(live[at]) === videos[at]) return live[at]
    if (quote && videos[at]) {
      const clips = live.filter(isVideo)
      const count = videos.filter(Boolean).length
      if (clips.length === count) return clips[videos.slice(0, at).filter(Boolean).length]
      // A newly mounted player and its original poster can coexist while X
      // transitions from a compact quote. Only choose an unambiguous clip.
      const mounted = clips.filter((el) => el.querySelector('video'))
      if (count === 1 && mounted.length === 1) return mounted[0]
    }
  }
  let index = items.indexOf(box)
  if (index < 0) return
  expand(true, box)
  const layer = document.createElement('div')
  layer.id = 'deck-media'
  layer.setAttribute('role', 'dialog')
  layer.setAttribute('aria-modal', 'true')
  layer.setAttribute('aria-label', en ? 'Post media' : 'ポストの添付メディア')
  layer.addEventListener('wheel', (event) => event.preventDefault(), { passive: false })
  layer.style.cssText =
    'position:fixed;inset:0;margin:0;padding:0;border:0;width:100%;height:100%;overflow:hidden;z-index:2147483647;background:#06090d;color:white;display:grid;place-items:center'
  const status = document.createElement('span')
  status.setAttribute('role', 'status')
  status.style.cssText = 'position:absolute;z-index:2;color:white;background:#06090de0;font:16px system-ui'
  layer.append(status)
  const bar = document.createElement('div')
  bar.style.cssText =
    'position:absolute;top:12px;left:12px;right:12px;display:flex;gap:8px;align-items:center;z-index:2'
  const close = iconControl(en ? 'Close' : '閉じる', 'M6 6L18 18M18 6L6 18', 36, 18)
  close.style.marginLeft = 'auto'
  close.onclick = closeMedia
  const counter = document.createElement('output')
  counter.style.cssText =
    'padding:6px 12px;border-radius:18px;background:#141820dc;color:white;font:600 14px system-ui'
  const both = items.some(isVideo)
  const prev = iconControl(en ? 'Previous' : both ? '前のメディア' : '前の画像', 'M15.5 5L8.5 12L15.5 19', 46, 26)
  const next = iconControl(en ? 'Next' : both ? '次のメディア' : '次の画像', 'M8.5 5L15.5 12L8.5 19', 46, 26)
  for (const button of [prev, next]) {
    button.style.cssText += ';position:absolute;top:50%;transform:translateY(-50%)'
  }
  prev.style.left = next.style.right = '14px'
  layer.append(bar)
  if (items.length > 1) layer.append(prev, next)
  for (const el of [bar, prev, next]) el.style.pointerEvents = 'auto'
  document.body.append(layer)
  let restore: ((leaving: boolean) => void) | undefined
  let active: AbortController | undefined
  async function show(at: number) {
    if (at < 0 || at >= items.length) return
    active?.abort()
    active = new AbortController()
    const { signal } = active
    restore?.(true)
    status.textContent = ''
    restore = undefined
    index = at
    const item = findItem(at)
    prev.disabled = index === 0
    next.disabled = index === items.length - 1
    prev.style.visibility = prev.disabled ? 'hidden' : 'visible'
    next.style.visibility = next.disabled ? 'hidden' : 'visible'
    counter.textContent = index + 1 + ' / ' + items.length
    bar.replaceChildren()
    if (items.length > 1) bar.append(counter)
    bar.append(close)
    let media: HTMLVideoElement | HTMLImageElement
    if (videos[at]) {
      status.textContent = en ? 'Loading video…' : '動画を読み込んでいます…'
      // X pauses or removes offscreen attachments even when their video is in the top layer.
      const keepVisible = () => {
        const target = findItem(at)
        if (!target) return
        const rect = target.getBoundingClientRect()
        if (rect.height && (rect.top > innerHeight / 2 || rect.bottom < innerHeight / 2))
          target.scrollIntoView({ block: 'center', behavior: 'instant' })
      }
      window.addEventListener('scroll', keepVisible, { signal })
      window.addEventListener('resize', keepVisible, { signal })
      let video = item && playable(item)
      if (!video) {
        keepVisible()
        if (quote) host.send('quote-video', '1')
        const openQuote =
          quote &&
          (async () => {
            if (host.prepareQuote && !(await host.prepareQuote())) return
            if (!signal.aborted) quote.open()
          })
        video = await startPlayer(() => findItem(at), signal, openQuote)
        if (quote) host.send('quote-video', '0')
      }
      if (signal.aborted) return
      if (!video?.isConnected) {
        status.textContent = en ? 'Video unavailable' : '動画を読み込めませんでした'
        active.abort()
        return
      }
      keepVisible()
      restore = enlargePlayer(video, layer, status, signal, en)
      // Keep the selected player enlarged if a layout change replaces it
      // after playback has already started.
      const watcher = new MutationObserver(() => {
        if (!signal.aborted && !video.isConnected) void show(at)
      })
      watcher.observe(document.body, { subtree: true, childList: true })
      signal.addEventListener('abort', () => watcher.disconnect(), { once: true })
      media = video
    } else {
      const img = (item ?? items[at]).querySelector('img')
      if (!img) {
        status.textContent = en ? 'Image unavailable' : '画像を読み込めませんでした'
        return
      }
      const image = new Image()
      media = image
      const source = img.currentSrc || img.src
      const url = new URL(source, location.href)
      if (url.protocol === 'https:') url.searchParams.set('name', 'orig')
      image.alt = img.alt
      image.onerror = () => {
        image.onerror = null
        image.src = source
      }
      image.src = url.href
      image.style.cssText =
        'display:block;width:100%;height:100%;max-width:none;max-height:none;object-fit:contain;position:absolute;inset:0;z-index:1'
      layer.append(image)
      restore = () => image.remove()
    }
    if (download) {
      if (host.saveMedia) saveControls(bar, media, en, host.saveMedia)
      bar.append(close)
    }
  }
  const keys = (event: KeyboardEvent) => {
    if (
      !event.isTrusted ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      items.length < 2 ||
      !['ArrowLeft', 'ArrowRight'].includes(event.key)
    )
      return
    event.preventDefault()
    event.stopImmediatePropagation()
    void show(index + (event.key === 'ArrowLeft' ? -1 : 1))
  }
  prev.onclick = () => void show(index - 1)
  next.onclick = () => void show(index + 1)
  window.addEventListener('keydown', keys, true)
  dismiss = async () => {
    dismiss = () => {}
    layer.inert = true
    window.removeEventListener('keydown', keys, true)
    active?.abort()
    restore?.(false)
    if (quote) await quote.restore()
    layer.remove()
    dismiss = undefined
    expand(false, box)
    box.querySelector<HTMLElement>('.deck-enlarge')?.focus({ preventScroll: true })
  }
  void show(index)
  close.focus()
}

export function scanMedia(
  en: boolean,
  download: boolean,
  expand: Expand,
  host: GalleryHost,
  root: ParentNode = document,
) {
  if (dismiss) return
  for (const box of root.querySelectorAll<HTMLElement>(`article :is(${attachment})`)) {
    const existing = box.querySelector<HTMLElement>(':scope > .deck-enlarge')
    if (!supported(box)) {
      existing?.remove()
      continue
    }
    const video = isVideo(box)
    const options = String(en) + String(download) + String(video)
    if (existing?.dataset.options === options) continue
    existing?.remove()
    const button = iconControl(
      en ? 'Enlarge' : 'メディアを拡大',
      'M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15',
      34,
      20,
    )
    button.className = video ? 'deck-enlarge' : 'deck-enlarge deck-enlarge-photo'
    button.dataset.options = options
    button.style.cssText += video
      ? ';position:absolute;right:8px;top:8px;z-index:4'
      : ';position:absolute;right:2px;top:2px;z-index:1000;height:clamp(24px,40%,28px);width:auto;aspect-ratio:1'
    box.append(button)
    button.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.isTrusted) openGallery(box, en, download, expand, host)
    }
  }
}
