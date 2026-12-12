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

export function scanMedia(en: boolean, download: boolean, expand: (open: boolean) => void) {
  for (const box of document.querySelectorAll<HTMLElement>(
    'article [data-testid=tweetPhoto],article [data-testid=videoPlayer]',
  )) {
    const video = box.querySelector('video')
    const img = box.querySelector('img')
    const existing = box.querySelector<HTMLElement>('.deck-enlarge')
    const options = String(en) + String(download)
    if ((!video && !img) || existing?.dataset.options === options) continue
    existing?.remove()
    const button = control('⛶')
    button.title = en ? 'Enlarge' : 'メディアを拡大'
    button.className = 'deck-enlarge'
    button.dataset.options = options
    button.style.cssText += ';position:absolute;right:8px;top:8px;padding:3px 8px;font-size:19px;z-index:4'
    box.append(button)
    button.onclick = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (!e.isTrusted || dismiss) return
      const layer = document.createElement('div')
      layer.id = 'deck-media'
      layer.style.cssText =
        'position:fixed;inset:0;z-index:2147483647;background:#06090d;display:grid;place-items:center'
      const media = video || new Image()
      const oldStyle = media.style.cssText
      const controls = video?.controls
      const placeholder = document.createComment('media')
      if (video) {
        video.replaceWith(placeholder)
        video.controls = true
      } else if (img) {
        const url = new URL(img.src)
        url.searchParams.set('name', 'orig')
        media.src = url.href
        media.onerror = () => {
          media.onerror = null
          media.src = img.src
        }
      }
      media.style.cssText = 'width:100%;height:100%;object-fit:contain;position:absolute;inset:0'
      const bar = document.createElement('div')
      bar.style.cssText = 'position:absolute;top:12px;left:12px;right:12px;display:flex;gap:8px'
      layer.append(media, bar)
      const close = control('✕')
      close.style.marginLeft = 'auto'
      dismiss = () => {
        layer.remove()
        if (video) {
          video.style.cssText = oldStyle
          video.controls = !!controls
          placeholder.replaceWith(video)
        }
        dismiss = undefined
        expand(false)
      }
      close.onclick = closeMedia
      if (download) {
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
      bar.append(close)
      document.body.append(layer)
      expand(true)
      close.focus()
    }
  }
}
