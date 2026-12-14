import { app, BrowserWindow, Menu, ipcMain, nativeTheme, shell, dialog, autoUpdater, clipboard } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { Browsers } from './browsers'
import {
  initialState,
  webUrl,
  browserFor,
  type Boot,
  type State,
  type AddonCommand,
  type StoragePaths,
  type RestorePreview,
} from './model'
import { importPreviousSettings, readSettings, prepareStorage, writeSettings } from './storage'
import { isSystemIdle } from './views'
import { Desktop, index, localWindow, type Surface } from './desktop'
import { fetchBytes, githubRepo, portableAsset, unpackPortable } from './archive'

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
let desktop: Desktop | undefined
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
const browsers = new Browsers(configDir, app.isPackaged)
async function open(url: string, profile?: string) {
  const u = webUrl(url)
  if (!u) return false
  try {
    const browser = browsers.resolve(browserFor(state, profile))
    if (browser) {
      const child = spawn(browser.path, [...browser.args, u.href], {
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
    } else await shell.openExternal(u.href)
    return true
  } catch {
    return false
  }
}
async function saveMedia(win: BrowserWindow, format: string, input: unknown) {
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
    desktop?.signal({ type: 'updates', key: '', value: message })
  }
  autoUpdater.on('error', () => report('failed'))
  autoUpdater.on('update-not-available', () => report('current'))
  autoUpdater.on('update-downloaded', () => {
    updateReady = true
    report('ready')
  })
  autoUpdater.setFeedURL({ url: feed })
}
async function portableUpdate(win: BrowserWindow, install: boolean) {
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
    const result = await dialog.showMessageBox(win, {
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
  Menu.setApplicationMenu(null)
  nativeTheme.themeSource = state.prefs.theme
  const setupWindow: Surface | undefined = setup
    ? {
        win: localWindow({ width: 660, height: 700, minWidth: 510, minHeight: 560, show: !test }, true),
        deck: state.active,
      }
    : undefined
  function local(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
    const surface = setupWindow ?? desktop?.forSender(e.sender)
    if (
      !surface ||
      surface.win.isDestroyed() ||
      surface.win.webContents !== e.sender ||
      e.senderFrame !== e.sender.mainFrame ||
      e.senderFrame.url !== pathToFileURL(index).href
    )
      return
    return surface
  }
  const handle = (channel: string, handler: (sender: Surface, ...args: any[]) => unknown) =>
    ipcMain.handle(channel, (e, ...args) => {
      const sender = local(e)
      if (!sender) throw Error('Invalid IPC source')
      return handler(sender, ...args)
    })
  nativeTheme.on('updated', () => desktop?.signal({ type: 'theme', key: '', value: dark() ? 'dark' : 'light' }))
  handle('boot', (sender): Boot => ({
    ...(desktop?.snapshot(sender) ?? { state, open: [], revision: 0 }),
    panel: sender.panel,
    avatars: desktop?.avatars ?? {},
    limits: desktop?.sessions.limits.readings(Date.now()) ?? [],
    demoPosts: desktop?.posts ?? [],
    idle: !setup && isSystemIdle(state.prefs.idleMinutes),
    maximized: sender.placement?.isMaximized() ?? false,
    warning,
    info: {
      win: isWin,
      doubleClickTime: sender.placement?.doubleClickTime,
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
      browsers: isWin ? browsers.choices() : undefined,
      feed: (!!feed && app.isPackaged) || portable,
      winget,
      repository,
    },
  }))
  let pending: { id: string; state: State } | undefined
  handle('pick-settings', async ({ win }): Promise<RestorePreview | 'invalid' | null> => {
    const selected = await dialog.showOpenDialog(win, {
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
  handle('pick-browser', async ({ win }) => {
    if (!isWin || !desktop) return null
    const chosen = await dialog.showOpenDialog(win, {
      title: english() ? 'Choose a browser executable' : 'ブラウザーの実行ファイルを選択',
      properties: ['openFile'],
      filters: [{ name: english() ? 'Browser' : 'ブラウザー', extensions: ['exe'] }],
    })
    if (chosen.canceled) return null
    const id = browsers.select(chosen.filePaths[0])
    if (!id) throw Error('Invalid browser')
    desktop.signal({ type: 'browsers', key: '', value: JSON.stringify(browsers.choices()) })
    return id
  })
  handle('pick-directory', async ({ win }) => {
    const selected = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
    })
    return selected.canceled ? null : selected.filePaths[0]
  })
  handle('apply-storage', (_, paths: StoragePaths, restore?: string) => {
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
    await setupWindow!.win.loadFile(index)
    return
  }
  const manager = (desktop = new Desktop(
    storage.profile,
    test,
    () => state,
    (next) => {
      if (closing) throw Error('Closing')
      writeSettings(file, next, storage)
      hasStorage = true
      state = next
    },
    open,
    saveMedia,
    (op) => {
      void clearSession(op).catch(() => manager.signal({ type: 'clearFailed', key: '' }))
    },
  ))
  ipcMain.on('caption-drag', (e, x, y, fraction, offset) => local(e)?.placement?.drag(x, y, fraction, offset))
  ipcMain.on('sync', (e, layout) => {
    const sender = local(e)
    if (sender) void manager.sync(sender, layout).catch((err) => console.error('Layout:', err.message))
  })
  ipcMain.on('command', (e, key, action) => local(e)?.views?.command(key, action))
  ipcMain.on('post-menu', (e, selection, body, author) => {
    local(e)?.views?.postMenu({ text: selection || body, body, author: selection ? '' : author })
  })
  if (test) handle('seed', (_, next) => manager.seed(next))
  handle('change', (sender, deck, change) => manager.change(sender, deck, change))
  handle('navigate', (sender, id, separate) => manager.navigate(sender, id, separate))
  handle('panel', (sender, panel) => manager.panel(sender, panel))
  handle('demo', (sender, post, action) => manager.demo(sender, post, action))
  handle('open', (_, url, profile) => open(url, profile))
  handle('extensions', (_, cmd: AddonCommand) => manager.addons(cmd, english()))
  handle('tools', async (sender, action: string) => {
    const { win, placement } = sender
    if (action === 'quit') return app.quit()
    if (action === 'minimize') return placement ? manager.minimize(sender) : win.minimize()
    if (action === 'maximize') return placement?.toggle()
    if (action === 'close-window') return placement ? manager.closeDecks() : win.close()
    if (action === 'notices') {
      const dest = path.join(storage.profile, 'notices.txt')
      fs.copyFileSync(path.join(__dirname, 'notices.txt'), dest)
      return shell.openPath(dest)
    }
    if (action === 'folder') return shell.openPath(configDir)
    if (action === 'export') {
      const file = await dialog.showSaveDialog(win, {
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
    if (portable && (action === 'updates' || action === 'portable'))
      return portableUpdate(win, action === 'portable')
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
      const choice = await dialog.showMessageBox(win, {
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
  await manager.start()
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
  app.on('second-instance', () => desktop?.activate())
  app
    .whenReady()
    .then(launch)
    .catch((err) => {
      console.error(err)
      app.exit(1)
    })
  app.on('window-all-closed', async () => {
    if (desktop?.resident) return
    await Promise.allSettled(clearingSessions)
    app.quit()
  })
  // An explicit tray quit can immediately follow closing the last login window.
  app.on('will-quit', (event) => {
    if (!clearingSessions.size) return
    event.preventDefault()
    void Promise.allSettled(clearingSessions).then(() => app.quit())
  })
}
