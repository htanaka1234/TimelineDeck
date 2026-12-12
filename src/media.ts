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
const playButton =
  '[data-testid=playButton],[aria-label="Play"],[aria-label="Play video"],[aria-label="動画を再生"],[aria-label="再生"]'
function isVideo(box: HTMLElement) {
  return box.matches(player) || !!box.querySelector(player + ',video,img[src*="video_thumb/"]')
}
// Some posts only mount the player when the native play control is activated.
function startPlayer(box: HTMLElement, play: HTMLElement) {
  return new Promise<HTMLVideoElement | null>((resolve) => {
    const done = () => {
      observer.disconnect()
      clearTimeout(timeout)
      resolve(box.querySelector('video'))
    }
    const observer = new MutationObserver(() => {
      if (box.querySelector('video')) done()
    })
    const timeout = setTimeout(done, 5000)
    observer.observe(box, { childList: true, subtree: true })
    play.click()
  })
}

function saveControls(bar: HTMLElement, media: HTMLVideoElement | HTMLImageElement, en: boolean) {
  const video = media instanceof HTMLVideoElement ? media : null
  const addSave = (frame: boolean) => {
    const record = !!video && !frame && video.currentSrc.startsWith('blob:')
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
function supported(box: HTMLElement) {
  return (
    !box.parentElement?.closest(attachment) &&
    (isVideo(box) ? !!box.querySelector('video,' + playButton) : !!box.querySelector('img'))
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
    'position:fixed;inset:0;z-index:2147483647;background:#06090d;color:white;display:grid;place-items:center'
  const bar = document.createElement('div')
  bar.style.cssText =
    'position:absolute;top:12px;left:12px;right:12px;display:flex;gap:8px;align-items:center;z-index:2'
  const close = control('✕')
  close.setAttribute('aria-label', en ? 'Close' : '閉じる')
  close.style.marginLeft = 'auto'
  close.onclick = closeMedia
  const counter = document.createElement('output')
  counter.style.cssText =
    'padding:6px 12px;border-radius:18px;background:#141820dc;color:white;font:600 14px system-ui'
  const prev = control('‹'),
    next = control('›')
  const both = items.some(isVideo)
  prev.title = en ? 'Previous' : both ? '前のメディア' : '前の画像'
  next.title = en ? 'Next' : both ? '次のメディア' : '次の画像'
  for (const button of [prev, next]) {
    button.setAttribute('aria-label', button.title)
    button.style.cssText +=
      ';position:absolute;top:50%;transform:translateY(-50%);font-size:30px;line-height:1;width:46px;height:46px'
  }
  prev.style.left = next.style.right = '14px'
  layer.append(bar)
  if (items.length > 1) layer.append(prev, next)
  document.body.append(layer)
  let restore: ((leaving: boolean) => void) | undefined
  let pending = false
  async function show(at: number) {
    if (pending || at < 0 || at >= items.length) return
    restore?.(true)
    restore = undefined
    index = at
    const item = items[index]
    prev.disabled = index === 0
    next.disabled = index === items.length - 1
    prev.style.visibility = prev.disabled ? 'hidden' : 'visible'
    next.style.visibility = next.disabled ? 'hidden' : 'visible'
    counter.textContent = index + 1 + ' / ' + items.length
    bar.replaceChildren()
    if (items.length > 1) bar.append(counter)
    bar.append(close)
    const img = item.querySelector('img')
    let video = item.querySelector('video')
    if (!video && isVideo(item)) {
      const play = item.querySelector<HTMLElement>(playButton)
      if (play) {
        pending = true
        video = await startPlayer(item, play)
        pending = false
        if (!layer.isConnected) return
      }
    }
    const media = video || new Image()
    if (video?.isConnected) {
      const original = video
      const oldStyle = original.style.cssText
      const controls = original.controls
      const placeholder = document.createComment('media')
      original.before(placeholder)
      // Keep the player connected throughout both moves to preserve the stream and playback position.
      layer.moveBefore(original, null)
      original.controls = true
      restore = (leaving) => {
        if (leaving || !placeholder.isConnected) original.pause()
        original.style.cssText = oldStyle
        original.controls = controls
        if (placeholder.isConnected && original.isConnected)
          placeholder.parentElement!.moveBefore(original, placeholder)
        placeholder.remove()
      }
    } else if (img && !isVideo(item) && media instanceof HTMLImageElement) {
      const source = img.currentSrc || img.src
      const url = new URL(source, location.href)
      if (url.protocol === 'https:') url.searchParams.set('name', 'orig')
      media.alt = img.alt
      media.onerror = () => {
        media.onerror = null
        media.src = source
      }
      media.src = url.href
      layer.append(media)
      restore = () => media.remove()
    } else {
      const message = document.createElement('p')
      message.textContent = en ? 'Media unavailable' : 'メディアを読み込めませんでした'
      layer.append(message)
      restore = () => message.remove()
      return
    }
    media.style.cssText =
      'display:block;width:100%;height:100%;max-width:none;max-height:none;object-fit:contain;position:absolute;inset:0;z-index:1'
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
    const button = control('⛶')
    button.title = en ? 'Enlarge' : 'メディアを拡大'
    button.setAttribute('aria-label', button.title)
    button.className = 'deck-enlarge'
    button.dataset.options = options
    button.style.cssText += ';position:absolute;right:8px;top:8px;padding:3px 8px;font-size:19px;z-index:4'
    box.append(button)
    button.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.isTrusted) openGallery(box, en, download, expand)
    }
  }
}
