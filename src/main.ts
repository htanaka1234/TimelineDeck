import { app, BrowserWindow, Menu, ipcMain, nativeTheme, shell, dialog, autoUpdater, clipboard } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import {
  initialState,
  webUrl,
  type Boot,
  type State,
  type AddonCommand,
  type StoragePaths,
  type RestorePreview,
} from './model'
import { importPreviousSettings, readSettings, prepareStorage, writeSettings } from './storage'
import { Extensions } from './extensions'
import { isSystemIdle, Views } from './views'
import { PanelWindows, rememberWindow, windowPlacement } from './windows'
import { fetchBytes, githubRepo, portableAsset, unpackPortable } from './archive'

const index = path.join(__dirname, 'index.html')
const isWin = process.platform === 'win32'
// Capture the original path before applying the user's Electron directory choices.
const configDir = app.getPath('userData')
const file = path.join(configDir, 'deck.json')
let storage: StoragePaths = { profile: configDir, session: configDir }
let hasStorage = false
const installer = process.argv.includes('--setup-storage')
const installDir = app.isPackaged ? path.dirname(process.execPath) : __dirname
let storageError = false
let closing = false
// A user can close the last window while a cancelled login is still clearing Chromium storage.
const clearingSessions = new Set<Promise<void>>()
function clearSession(operation: Promise<void>) {
  clearingSessions.add(operation)
  return operation.finally(() => clearingSessions.delete(operation))
}
const metadata = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'))
const feed = webUrl(metadata.updateFeed)?.protocol === 'https:' && metadata.updateFeed
const repository = githubRepo(metadata.repository?.url || '')
const wingetPath = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'winget.exe')
const winget = !!(
  isWin &&
  app.isPackaged &&
  /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(metadata.wingetId) &&
  fs.existsSync(wingetPath)
)
const test = process.argv.includes('--test-deck')
let state: State
let win: BrowserWindow
let panels: PanelWindows | undefined
let warning = ''
let checking = false
let updateReady = false
let updateStatus = ''
const portable = isWin && app.isPackaged && !!repository && !feed && !winget
let nextPortable: ReturnType<typeof portableAsset> = null
const english = () =>
  state.prefs.language === 'en' || (state.prefs.language === 'system' && !app.getLocale().startsWith('ja'))
const dark = () =>
  state.prefs.theme === 'dark' || (state.prefs.theme === 'system' && nativeTheme.shouldUseDarkColors)
function readState() {
  if (fs.existsSync(file)) {
    try {
      const parsed = readSettings(file, storage)
      storage = parsed.storage
      hasStorage = parsed.hasStorage
      return parsed.state
    } catch {}
    const backup = file + '.' + Date.now() + '.bak'
    fs.copyFileSync(file, backup)
    warning = path.basename(backup)
  }
  return initialState()
}
function edgeInfo() {
  const exe = ['PROGRAMFILES(X86)', 'PROGRAMFILES', 'LOCALAPPDATA']
    .map((k) => path.join(process.env[k] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    .find((f) => path.isAbsolute(f) && fs.existsSync(f))
  if (!exe) return { exe, profiles: [] }
  const dir = path.join(process.env.LOCALAPPDATA!, 'Microsoft', 'Edge', 'User Data')
  const profiles = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /^(Default|Profile \d+)$/.test(f)) : []
  return { exe, profiles: profiles.length ? profiles : ['Default'] }
}
const edge: { exe?: string; profiles: string[] } = isWin ? edgeInfo() : { exe: undefined, profiles: [] }
async function open(url: string) {
  const u = webUrl(url)
  if (!u) return false
  try {
    if (edge.exe && edge.profiles.includes(state.prefs.edge)) {
      const child = spawn(edge.exe, ['--profile-directory=' + state.prefs.edge, u.href], {
        shell: false,
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
      child.on('error', () => {})
      child.unref()
    } else await shell.openExternal(u.href)
    return true
  } catch {
    return false
  }
}
async function saveMedia(format: string, input: unknown) {
  try {
    let bytes: Buffer
    let ext = format
    if (typeof input === 'string') {
      const url = new URL(input)
      if (
        url.origin !== (format === 'mp4' ? 'https://video.twimg.com' : 'https://pbs.twimg.com') ||
        url.username ||
        url.password
      )
        return 'error'
      bytes = await fetchBytes(url.href, 128 * 1024 * 1024)
      if (format === 'image') ext = bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : 'webp'
    } else if (input instanceof ArrayBuffer && input.byteLength <= 128 * 1024 * 1024) bytes = Buffer.from(input)
    else return 'error'
    if (!['jpg', 'png', 'webp', 'mp4'].includes(ext) || !bytes.length) return 'error'
    const folder = path.join(app.getPath(ext === 'mp4' ? 'videos' : 'pictures'), 'TimelineDeck')
    fs.mkdirSync(folder, { recursive: true })
    const result = await dialog.showSaveDialog(win, {
      defaultPath: path.join(folder, 'X-' + Date.now() + '.' + ext),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (result.canceled) return 'cancel'
    await fs.promises.writeFile(result.filePath, bytes)
    shell.showItemInFolder(result.filePath)
    return 'ok'
  } catch {
    return 'error'
  }
}
function updates() {
  if (!feed || !app.isPackaged) return
  const report = (message: string) => {
    checking = false
    updateStatus = message
    if (!win.isDestroyed()) win.webContents.send('signal', { type: 'updates', key: '', value: message })
  }
  autoUpdater.on('error', () => report('failed'))
  autoUpdater.on('update-not-available', () => report('current'))
  autoUpdater.on('update-downloaded', () => {
    updateReady = true
    report('ready')
  })
  autoUpdater.setFeedURL({ url: feed })
}
async function portableUpdate(install: boolean) {
  if (checking) return 'checking'
  checking = true
  try {
    if (!nextPortable || !install) {
      const json = await fetchBytes(
        'https://api.github.com/repos/' + repository + '/releases/latest',
        2 * 1024 * 1024,
      )
      nextPortable = portableAsset(repository, app.getVersion(), process.arch, JSON.parse(json.toString()))
      return nextPortable ? 'zip ' + nextPortable.tag : 'current'
    }
    const { url, tag, digest } = nextPortable
    const result = await dialog.showMessageBox(panels?.settings || win, {
      message: english() ? 'Download and restart with ' + tag + '?' : tag + ' をダウンロードして再起動しますか？',
      detail:
        url +
        '\n\n' +
        (english()
          ? 'The new version is saved in Downloads. The current folder is kept.'
          : '新版をダウンロードフォルダーに展開します。現在のフォルダーは残ります。'),
      buttons: english() ? ['Cancel', 'Update'] : ['キャンセル', '更新'],
      cancelId: 0,
      defaultId: 0,
    })
    if (result.response !== 1) return 'zip ' + tag
    const bytes = await fetchBytes(url, 256 * 1024 * 1024)
    const dest = fs.mkdtempSync(path.join(app.getPath('downloads'), 'TimelineDeck-' + tag + '-'))
    // Preserve the running version and any files the user put beside it.
    const root = await unpackPortable(bytes, digest, dest)
    const exe = path.join(root, 'TimelineDeck.exe')
    if (!fs.existsSync(path.join(root, 'resources', 'app.asar'))) throw Error('Invalid app bundle')
    shell.showItemInFolder(exe)
    app.relaunch({ execPath: exe, args: [] })
    app.quit()
    return 'ready'
  } catch {
    return 'failed'
  } finally {
    checking = false
  }
}
async function launch() {
  const setup = installer || storageError
  const transparent = isWin && !setup
  const placementFile = path.join(storage.profile, 'window.json')
  const placement = setup ? null : windowPlacement(placementFile)
  const bounds = placement?.bounds ?? { width: 660, height: 700 }
  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    ...bounds,
    minWidth: setup ? 510 : Math.min(780, bounds.width),
    minHeight: Math.min(560, bounds.height),
    show: !test,
    alwaysOnTop: !setup && state.prefs.alwaysOnTop,
    transparent,
    backgroundColor: transparent ? '#00000000' : dark() ? '#0e1218' : '#f4f6f9',
    icon: path.join(__dirname, 'app.ico'),
    title: 'TimelineDeck',
    frame: !isWin || setup,
    webPreferences: {
      ...(setup ? { partition: 'setup' } : {}),
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      navigateOnDragDrop: false,
    },
  })
  const wc = win.webContents
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.session.setPermissionRequestHandler((_wc, _p, callback) => callback(false))
  const local = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) =>
    e.sender === wc && e.senderFrame === wc.mainFrame && e.senderFrame.url === pathToFileURL(index).href
  const handle = (channel: string, handler: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (e, ...args) => {
      if (!local(e)) throw Error('Invalid IPC source')
      return handler(...args)
    })
  const theme = () => {
    nativeTheme.themeSource = state.prefs.theme
  }
  nativeTheme.on('updated', () => {
    if (win.isDestroyed()) return
    wc.send('signal', { type: 'theme', key: '', value: dark() ? 'dark' : 'light' })
  })
  theme()
  const windowState = setup ? undefined : rememberWindow(win, placementFile)
  ipcMain.on('caption-drag', (e, x, y, fraction, offset) => {
    if (local(e)) windowState?.drag(x, y, fraction, offset)
  })
  handle('boot', (): Boot => ({
    state,
    idle: !setup && isSystemIdle(state.prefs.idleMinutes),
    maximized: windowState?.isMaximized() ?? false,
    warning,
    info: {
      win: isWin,
      dark: dark(),
      english: !app.getLocale().startsWith('ja'),
      data: configDir,
      settingsFile: file,
      storage,
      setup,
      storageError,
      version: app.getVersion(),
      arch: process.arch,
      electron: process.versions.electron,
      edge: edge.profiles,
      feed: (!!feed && app.isPackaged) || portable,
      winget,
      repository,
    },
  }))
  let pending: { id: string; state: State } | undefined
  handle('pick-settings', async (): Promise<RestorePreview | 'invalid' | null> => {
    const selected = await dialog.showOpenDialog(panels?.settings || win, {
      properties: ['openFile'],
      filters: [{ name: 'TimelineDeck', extensions: ['json'] }],
    })
    if (selected.canceled) return null
    const source = selected.filePaths[0]
    pending = undefined
    try {
      if (fs.statSync(source).size > 16 * 1024 * 1024) return 'invalid'
      const imported = readSettings(source, storage)
      pending = { id: crypto.randomUUID(), state: imported.state }
      return {
        id: pending.id,
        file: path.basename(source),
        profiles: pending.state.profiles.length,
        decks: pending.state.decks.length,
        storage: imported.storage,
      }
    } catch {
      return 'invalid'
    }
  })
  handle('pick-directory', async () => {
    const selected = await dialog.showOpenDialog(panels?.settings || win, {
      properties: ['openDirectory', 'createDirectory'],
    })
    return selected.canceled ? null : selected.filePaths[0]
  })
  handle('apply-storage', (paths: StoragePaths, restore?: string) => {
    if (closing || (restore && restore !== pending?.id)) return false
    const next = prepareStorage(paths, installDir)
    const restored = restore ? pending!.state : state
    if (restore || !hasStorage || storage.profile !== next.profile || storage.session !== next.session) {
      writeSettings(file, restored, next, true)
    }
    closing = true
    if (!installer && !test) app.relaunch()
    setImmediate(() => app.quit())
    return true
  })
  if (setup) {
    await win.loadFile(index)
    return
  }
  const windows = new PanelWindows(win, test, (child) => views.detach(child))
  panels = windows
  const extensions = new Extensions(path.join(storage.profile, 'extensions'), () => windows.settings)
  const views = new Views(win, windows.children, extensions, open, saveMedia, test)
  handle('save', (value: State) => {
    if (closing) return false
    const before = state
    writeSettings(file, value, storage)
    hasStorage = true
    state = value
    if (value.prefs.theme !== before.prefs.theme) theme()
    if (value.prefs.alwaysOnTop !== before.prefs.alwaysOnTop) windows.setOnTop(value.prefs.alwaysOnTop)
    for (const p of before.profiles)
      if (!value.profiles.some((a) => a.id === p.id)) {
        void clearSession(views.forget(p.id)).catch(() => {
          if (!wc.isDestroyed()) wc.send('signal', { type: 'clearFailed', key: '' })
        })
      }
    return true
  })
  ipcMain.on('sync', (e, layout) => {
    if (local(e)) void views.sync(layout).catch((err) => console.error('Layout:', err.message))
  })
  ipcMain.on('command', (e, key, action) => {
    if (local(e)) views.command(key, action)
  })
  ipcMain.on('post-menu', (e, selection, body, author) => {
    if (local(e)) views.postMenu({ text: selection || body, body, author: selection ? '' : author })
  })
  handle('open', open)
  handle('extensions', async (cmd: AddonCommand) => {
    await Promise.all(state.profiles.map((p) => views.prepare(p.id)))
    return extensions.run(cmd, english())
  })
  handle('tools', async (action: string) => {
    if (action === 'minimize') return win.minimize()
    if (action === 'maximize') return windowState?.toggle()
    if (action === 'close-window') return win.close()
    if (action === 'notices') {
      const dest = path.join(storage.profile, 'notices.txt')
      fs.copyFileSync(path.join(__dirname, 'notices.txt'), dest)
      return shell.openPath(dest)
    }
    if (action === 'cancel-login') await clearSession(views.cancelLogin(state.profiles.map((p) => p.id)))
    if (action === 'folder') return shell.openPath(configDir)
    if (action === 'export') {
      const file = await dialog.showSaveDialog(windows.settings, {
        defaultPath: 'TimelineDeck.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      if (!file.canceled) {
        writeSettings(file.filePath, state, storage)
        return 'saved'
      }
    }
    if (action === 'feedback') {
      const text =
        'TimelineDeck ' +
        app.getVersion() +
        ' • Electron ' +
        process.versions.electron +
        ' • ' +
        process.platform +
        ' ' +
        process.arch
      clipboard.writeText(text)
      if (repository)
        await open('https://github.com/' + repository + '/issues/new?body=' + encodeURIComponent(text + '\n\n'))
      return 'copied'
    }
    if (portable && (action === 'updates' || action === 'portable')) return portableUpdate(action === 'portable')
    if (action === 'updates' && feed && app.isPackaged) {
      if (!checking && !updateReady) {
        checking = true
        try {
          autoUpdater.checkForUpdates()
        } catch {
          checking = false
          updateStatus = 'failed'
        }
      }
      return checking ? 'checking' : updateStatus
    }
    if (action === 'restart' && updateReady) autoUpdater.quitAndInstall()
    if (action === 'winget' && winget) {
      const choice = await dialog.showMessageBox(windows.settings, {
        message: english() ? 'Exit and update via WinGet?' : 'アプリを終了し、WinGet で更新しますか？',
        detail: metadata.wingetId,
        buttons: english() ? ['Cancel', 'Update'] : ['キャンセル', '更新'],
        cancelId: 0,
        defaultId: 0,
      })
      if (choice.response === 1) {
        const child = spawn(wingetPath, ['upgrade', '--id', metadata.wingetId, '--exact'], {
          shell: false,
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        })
        await new Promise<void>((resolve, reject) => {
          child.once('spawn', resolve)
          child.once('error', reject)
        })
        child.unref()
        app.quit()
      }
    }
    return ''
  })
  updates()
  win.on('close', () => views.clear())
  wc.on('render-process-gone', () => views.clear())
  if (placement?.maximized) win.maximize()
  await win.loadFile(index)
}
if (!app.requestSingleInstanceLock()) {
  if (installer && !test)
    dialog.showErrorBox(
      'TimelineDeck',
      '実行中のアプリで「設定」→「データ管理」→「保存先と設定の復元」を開いてください。\nOpen Settings → Data → Storage and restore in the running app.',
    )
  app.quit()
} else {
  if (isWin) app.setAppUserModelId('htanaka1234.TimelineDeck')
  if (!test && !app.commandLine.hasSwitch('user-data-dir')) {
    try {
      importPreviousSettings(file, app.getPath('appData'))
    } catch {
      storageError = true
      dialog.showErrorBox(
        'TimelineDeck',
        '旧版の設定を引き継げませんでした。元のファイルは変更していません。設定の復元画面を開きます。\nCould not import previous settings. The original file is unchanged. Opening storage and restore.',
      )
    }
  }
  state = readState()
  if (!installer) {
    try {
      storage = prepareStorage(storage, installDir)
      app.setPath('userData', storage.profile)
      app.setPath('sessionData', storage.session)
    } catch {
      storageError = true
    }
  }
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  app
    .whenReady()
    .then(launch)
    .catch((err) => {
      console.error(err)
      app.exit(1)
    })
  app.on('window-all-closed', async () => {
    await Promise.allSettled(clearingSessions)
    app.quit()
  })
}
