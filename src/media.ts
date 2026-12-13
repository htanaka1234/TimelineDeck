import { ipcRenderer } from 'electron'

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
        if (bytes > 128 * 1024 * 1024) {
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

// Use an overlay so CSS background images and ordinary img elements are
// blurred together, without blurring the controls or the separate gallery.
export const blurPhotos = `
  ${photo} { contain:paint; overflow:hidden!important }
  ${photo}::after {
    content:"";position:absolute;inset:0;pointer-events:none;z-index:3;
    backdrop-filter:blur(14px);background:rgba(127,127,127,.06)
  }`

export function shrinkPhotos(enabled: boolean) {
  const old = new Set(document.querySelectorAll('[data-deck-shrink]'))
  if (enabled) {
    for (const box of document.querySelectorAll<HTMLElement>(photo)) {
      // X often absolutely positions the photo inside a proportional frame.
      // Resize that frame so the next row moves up too. Leave mixed videos alone.
      let frame = box
      for (let el = box.parentElement; el && !el.matches(postScope); el = el.parentElement) {
        if (el.querySelector('[data-testid=tweetText], [data-testid=User-Name], [role=group], video, ' + player))
          break
        if (el.style.aspectRatio || el.querySelector(':scope > [style*="padding-bottom"]')) {
          frame = el
          break
        }
      }
      if (!frame.hasAttribute('data-deck-shrink')) frame.setAttribute('data-deck-shrink', '')
      old.delete(frame)
    }
  }
  for (const el of old) el.removeAttribute('data-deck-shrink')
}
const playButton =
  '[data-testid=playButton],[aria-label="Play"],[aria-label="Play video"],[aria-label="動画を再生"],[aria-label="再生"]'
function isVideo(box: HTMLElement) {
  return box.matches(player) || !!box.querySelector(player + ',video,img[src*="video_thumb/"]')
}
function playable(box: HTMLElement) {
  return Array.from(box.querySelectorAll('video')).find(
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
function startPlayer(find: () => HTMLElement | undefined, signal: AbortSignal) {
  return new Promise<HTMLVideoElement | undefined>((resolve) => {
    let activated: HTMLElement | undefined
    let clicked = false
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
      if (clicked) return
      const play = playControl(box)
      if (play && !play.matches(':disabled, [aria-disabled=true]')) {
        clicked = true
        play.click()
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

function saveControls(bar: HTMLElement, media: HTMLVideoElement | HTMLImageElement, en: boolean) {
  const video = media instanceof HTMLVideoElement ? media : null
  const addSave = (frame: boolean) => {
    const record = !!video && !frame && (!!video.srcObject || (video.currentSrc || video.src).startsWith('blob:'))
    const save = control(
      frame
        ? en
          ? 'Save frame'
          : 'フレームを保存'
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
        let data: string | ArrayBuffer = media.currentSrc || media.src
        if (frame && video) {
          const c = document.createElement('canvas')
          c.width = video.videoWidth
          c.height = video.videoHeight
          c.getContext('2d')!.drawImage(video, 0, 0)
          const png = await new Promise<Blob | null>((res) => c.toBlob(res))
          data = await png!.arrayBuffer()
        } else if (record) data = await videoData(video!)
        const result = await ipcRenderer.invoke('save-media', frame ? 'png' : video ? 'mp4' : 'image', data)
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

// A quote or nested post has its own set of attachments. A poster belongs to its video.
const postScope =
  'article,[data-testid=quoteTweet],[data-testid=quoteTweetContainer],div[role=link]:has([data-testid=User-Name])'
// An overlay Play button can be a sibling of the poster. Never activate
// controls from a different attachment or an embedded quote.
function playControl(box: HTMLElement) {
  const direct = box.matches(playButton) ? box : box.querySelector<HTMLElement>(playButton)
  if (direct) return direct
  for (let parent = box.parentElement; parent && !parent.matches(postScope); parent = parent.parentElement) {
    if (Array.from(parent.querySelectorAll(attachment)).some((other) => !box.contains(other))) break
    const button = parent.querySelector<HTMLElement>(playButton)
    if (button && button.closest(postScope) === box.closest(postScope)) return button
  }
}
function supported(box: HTMLElement) {
  return (
    !box.parentElement?.closest(attachment) &&
    (isVideo(box)
      ? !!box.querySelector('video,img[src*="video_thumb/"]') || !!playControl(box)
      : !!box.querySelector('img'))
  )
}
function attachments(scope: Element) {
  return Array.from(scope.querySelectorAll<HTMLElement>(attachment)).filter(
    (box) => box.closest(postScope) === scope && supported(box),
  )
}

type Expand = (open: boolean, post: HTMLElement) => void
function openGallery(box: HTMLElement, en: boolean, download: boolean, expand: Expand) {
  const scope = box.closest(postScope)
  if (!scope || dismiss) return
  const items = attachments(scope)
  const permalink = Array.from(scope.querySelectorAll('time'))
    .find((time) => time.closest(postScope) === scope)
    ?.closest('a')?.href
  const videos = items.map(isVideo)
  function findItem(at: number) {
    const original = items[at]
    if (original.isConnected) return original
    // Reflow on expansion can remount all the media or even the post.
    const post = scope?.isConnected
      ? scope
      : permalink
        ? Array.from(document.querySelectorAll('time'))
            .find((time) => time.closest('a')?.href === permalink)
            ?.closest(postScope)
        : null
    if (!post) return
    const live = attachments(post)
    if (live.length === items.length && isVideo(live[at]) === videos[at]) return live[at]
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
      const video = (item && playable(item)) || (await startPlayer(() => findItem(at), signal))
      if (signal.aborted) return
      if (!video?.isConnected) {
        status.textContent = en ? 'Video unavailable' : '動画を読み込めませんでした'
        return
      }
      restore = enlargePlayer(video, layer, status, signal, en)
      // Keep the selected player enlarged if a layout change replaces it
      // after playback has already started.
      const watcher = new MutationObserver(() => {
        if (!signal.aborted && !video.isConnected) void show(at)
      })
      watcher.observe(video.closest(postScope)?.parentElement ?? document.body, { subtree: true, childList: true })
      signal.addEventListener('abort', () => watcher.disconnect(), { once: true })
      media = video
    } else {
      const img = item?.querySelector('img')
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
      saveControls(bar, media, en)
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
  dismiss = () => {
    window.removeEventListener('keydown', keys, true)
    active?.abort()
    restore?.(false)
    layer.remove()
    dismiss = undefined
    expand(false, box)
    box.querySelector<HTMLElement>('.deck-enlarge')?.focus({ preventScroll: true })
  }
  void show(index)
  close.focus()
}

export function scanMedia(en: boolean, download: boolean, expand: Expand) {
  if (dismiss) return
  for (const box of document.querySelectorAll<HTMLElement>(`article :is(${attachment})`)) {
    const existing = box.querySelector<HTMLElement>(':scope > .deck-enlarge')
    if (!supported(box)) {
      existing?.remove()
      continue
    }
    const options = String(en) + String(download)
    if (existing?.dataset.options === options) continue
    existing?.remove()
    const button = iconControl(
      en ? 'Enlarge' : 'メディアを拡大',
      'M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15',
      34,
      20,
    )
    button.className = 'deck-enlarge'
    button.dataset.options = options
    button.style.cssText += ';position:absolute;right:8px;top:8px;z-index:4'
    box.append(button)
    button.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.isTrusted) openGallery(box, en, download, expand)
    }
  }
}
