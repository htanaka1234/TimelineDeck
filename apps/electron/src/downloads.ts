import { app, dialog, type BrowserWindow } from 'electron'
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { webUrl, type Language } from '@timelinedeck/core/model'
import type { DownloadAction, DownloadSettings } from '@timelinedeck/core/deck'

// Keep writable destinations local. Imported deck settings cannot authorize a folder.
const file = () => path.join(app.getPath('userData'), 'downloads.json')

function read(): DownloadSettings {
  const system = app.getPath('downloads')
  try {
    const { folder, ask } = JSON.parse(readFileSync(file(), 'utf8'))
    if (typeof ask !== 'boolean' || (folder !== null && (typeof folder !== 'string' || !path.isAbsolute(folder))))
      throw Error('Invalid downloads settings')
    return { folder: folder ?? system, system: folder === null, ask }
  } catch (error) {
    return { folder: system, system: true, ask: (error as NodeJS.ErrnoException).code !== 'ENOENT' }
  }
}

export async function downloads(win: BrowserWindow, action: DownloadAction) {
  const settings = read()
  if (action === 'get') return settings
  if (action === 'choose') {
    const result = await dialog.showOpenDialog(win, {
      defaultPath: settings.folder,
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return settings
    settings.folder = result.filePaths[0]
    settings.system = false
  } else if (action === 'reset') {
    settings.system = true
    settings.folder = app.getPath('downloads')
  } else if (action === 'ask' || action === 'direct') settings.ask = action === 'ask'
  else throw Error('Invalid downloads action')
  writeFileSync(file(), JSON.stringify({ folder: settings.system ? null : settings.folder, ask: settings.ask }))
  return settings
}

type Tile = { owner: () => BrowserWindow; click?: number; prompting?: boolean }
const tiles = new WeakMap<Electron.WebContents, Tile>()

export const isWebTile = (wc: Electron.WebContents | null) => wc !== null && tiles.has(wc)

// Only browser tiles register here. Extension pages share their session.
export function trackDownloads(wc: Electron.WebContents, owner: () => BrowserWindow) {
  const tile: Tile = { owner }
  tiles.set(wc, tile)
  wc.on('before-mouse-event', (_, mouse) => {
    if (mouse.type === 'mouseUp' && mouse.button === 'left') tile.click = performance.now()
  })
  wc.on('before-input-event', (_, key) => {
    if (key.type === 'keyDown' && !key.isAutoRepeat && ['Enter', ' '].includes(key.key))
      tile.click = performance.now()
  })
  wc.on('did-navigate', () => {
    tile.click = undefined
  })
  wc.once('destroyed', () => tiles.delete(wc))
}

function numbered(folder: string, filename: string, i: number) {
  const { name, ext } = path.parse(filename)
  return path.join(folder, name + (i ? ' (' + i + ')' : '') + ext)
}

export function handleDownload(
  event: Electron.Event,
  item: Electron.DownloadItem,
  wc: Electron.WebContents,
  language: Language,
) {
  const tile = tiles.get(wc)
  if (!tile || tile.prompting || wc.isDestroyed() || tile.owner().isDestroyed()) return event.preventDefault()
  const click = tile.click
  tile.click = undefined
  const source = webUrl(item.getURL())
  if (!webUrl(wc.getURL()) || !source || !item.getURLChain().every(webUrl)) return event.preventDefault()

  const filename = item.getFilename()
  if (
    !filename ||
    /^[. ]|[. ]$|[<>:"/\\|?*\p{Cc}\p{Cf}]|^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(\.|$)/iu.test(filename)
  )
    return event.preventDefault()
  const { folder, ask } = read()
  const initiated = click !== undefined && performance.now() - click <= 5000 && item.hasUserGesture()
  // Prompt for unfamiliar or active file types even in direct mode.
  if (initiated && !ask && /\.(txt|png|jpe?g|gif|webp|avif|pdf|mp3|mp4|webm|wav|zip)$/i.test(filename)) {
    for (let i = 0; i < 1000; i++) {
      const target = numbered(folder, filename, i)
      try {
        writeFileSync(target, '', { flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
        break
      }
      // Reserve the name before returning to Chromium. Never remove a replacement.
      const reservation = statSync(target, { throwIfNoEntry: false })
      item.once('done', (_, state) => {
        if (state === 'completed' || !reservation) return
        void stat(target)
          .then((file) => {
            if (file.size === 0 && file.ino === reservation.ino && file.birthtimeMs === reservation.birthtimeMs)
              return unlink(target)
          })
          .catch(() => {})
      })
      item.setSavePath(target)
      return
    }
  }
  const en = language === 'en' || (language === 'system' && !app.getLocale().startsWith('ja'))
  const title = en ? 'Download from ' + source.origin : source.origin + ' からダウンロード'
  // Electron requires approval or cancellation before will-download returns.
  tile.prompting = true
  try {
    const target = dialog.showSaveDialogSync(tile.owner(), {
      title,
      message: title,
      buttonLabel: en ? 'Save' : '保存する',
      defaultPath: path.join(folder, filename),
      properties: ['showOverwriteConfirmation'],
    })
    if (!target || wc.isDestroyed()) return event.preventDefault()
    item.setSavePath(target)
  } catch {
    event.preventDefault()
  } finally {
    tile.prompting = false
  }
}

export async function savePng(win: BrowserWindow, data: string, check: () => void, name: 'image' | 'screenshot') {
  const { folder, ask } = read()
  const bytes = Buffer.from(data.slice('data:image/png;base64,'.length), 'base64')
  if (!ask) {
    for (let i = 0; i < 1000; i++) {
      check()
      try {
        await writeFile(numbered(folder, name + '.png', i), bytes, { flag: 'wx' })
        return true
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'EEXIST') continue
        if (code === 'EACCES' || code === 'ENOENT' || code === 'ENOTDIR' || code === 'EPERM' || code === 'EROFS')
          break
        throw error
      }
    }
  }
  check()
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(folder, name + '.png'),
    filters: [{ name: 'PNG', extensions: ['png'] }],
  })
  if (canceled) return false
  check()
  if (path.extname(filePath).toLowerCase() !== '.png') throw Error('Choose a PNG file')
  await writeFile(filePath, bytes)
  return true
}
