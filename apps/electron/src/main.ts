import { sharedSettings } from './shared-settings'
import { imageExtension, maxMediaBytes, mediaURL } from '@timelinedeck/core/media'
import { app, BrowserWindow, Menu, ipcMain, nativeTheme, shell, dialog, autoUpdater, clipboard } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import originalFs from 'node:original-fs'
import { pathToFileURL } from 'node:url'
import { findWinGet, launchDetached } from '@timelinedeck/platform/launch'
import { isLinux, isMac, isWindows } from '@timelinedeck/platform/native'
import { nativeResources } from './environment'
import { Browsers } from '@timelinedeck/platform/browsers'
import { downloads } from './downloads'
import {
  initialState,
  webUrl,
  browserFor,
  type Boot,
  type State,
  type AddonCommand,
  type StoragePaths,
  type RestorePreview,
} from '@timelinedeck/core/model'
import {
  importPreviousSettings,
  readSettings,
  prepareStorage,
  storageInstallRoot,
  validateStorage,
  writeSettings,
} from '@timelinedeck/platform/storage'
import { isSystemIdle } from './views'
import { Desktop, index, localWindow, type Surface } from './desktop'
import { fetchBytes, githubRepo, portableExecutable, unpackPortable } from '@timelinedeck/platform/archive'
import { downloadUpdate, verifyInstaller, windowsAsset } from '@timelinedeck/platform/updates'

const installDir = app.isPackaged ? storageInstallRoot(process.execPath) : __dirname
// Protect the fixed config directory (including Electron's --user-data-dir)
// before the single instance lock, migration, backups or setup can write there.
const configDir = (() => {
  if (!app.isPackaged || !isMac) return app.getPath('userData')
  try {
    // Check the flag itself before asking Electron for its derived paths.
    const override = app.commandLine.getSwitchValue('user-data-dir')
    if (override) validateStorage({ profile: override, session: override }, installDir)
    const profile = app.getPath('userData')
    validateStorage({ profile, session: app.getPath('sessionData') }, installDir)
    return profile
  } catch (error) {
    // Unlike console.error, this cannot leave the diagnostic buffered on early exit.
    try {
      fs.writeSync(2, 'TimelineDeck: Choose a data directory outside the application bundle.\n')
    } finally {
      app.exit(1)
    }
    throw error // Do not proceed even if Electron is still shutting down.
  }
})()
const file = path.join(configDir, 'deck.json')
let storage: StoragePaths = { profile: configDir, session: configDir }
let hasStorage = false
let firstLogin = false
const installer = process.argv.includes('--setup-storage')
let storageError = false
let closing = false
// A user can close the last window while a cancelled login is still clearing Chromium storage.
const clearingSessions = new Set<Promise<void>>()
function clearSession(operation: Promise<void>) {
  clearingSessions.add(operation)
  return operation.finally(() => clearingSessions.delete(operation))
}
const metadata = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'))
const feed = !isLinux && webUrl(metadata.updateFeed)?.protocol === 'https:' && metadata.updateFeed
const repository = githubRepo(metadata.repository?.url || '')
const winget = app.isPackaged ? findWinGet(metadata.wingetId) : undefined
const test = process.argv.includes('--test-deck')
// Only the performance harness can restore the pre-optimization settings.
const benchmark = test ? process.argv.find((arg) => arg.startsWith('--variant='))?.slice(10) : undefined
const legacy = benchmark === 'baseline' || benchmark === 'limit'
// Tiles of one account share a renderer. Each would otherwise keep its own copy
// of X's scripts and heap. Accounts and sites still stay in separate processes.
// Chromium reads --renderer-process-limit before this script runs, so it cannot be used here.
if (!benchmark) app.commandLine.appendSwitch('process-per-site')
const hideLoadedPlaceholder = !legacy && benchmark !== 'software'
let state: State
let desktop: Desktop | undefined
let warning = ''
const githubUpdates =
  isWindows && app.isPackaged && !!repository && !feed && !winget && !app.commandLine.hasSwitch('user-data-dir')
const canUpdate = app.isPackaged && (!!feed || githubUpdates)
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
      firstLogin = !!parsed.firstLogin && !parsed.state.profiles.length
      return parsed.state
    } catch {}
    const backup = file + '.' + Date.now() + '.bak'
    fs.copyFileSync(file, backup)
    warning = path.basename(backup)
  } else firstLogin = true
  return initialState()
}
const browsers = new Browsers(configDir, nativeResources)
async function open(url: string, profile?: string) {
  const u = webUrl(url)
  if (!u) return false
  try {
    const browser = browsers.resolve(browserFor(state, profile))
    if (browser) await launchDetached(browser.path, [...browser.args, u.href])
    else await shell.openExternal(u.href)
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
      const url = mediaURL(format, input)
      if (!url) return 'error'
      bytes = await fetchBytes(url, maxMediaBytes, 'error')
      if (format === 'image') ext = imageExtension(bytes)
    } else if (
      (format === 'png' || format === 'mp4') &&
      input instanceof ArrayBuffer &&
      input.byteLength <= maxMediaBytes
    )
      bytes = Buffer.from(input)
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
// Air accepts the same switches. They override the setting for one run.
function useHardware() {
  if (process.argv.includes('--software')) return false
  if (process.argv.includes('--hardware')) return true
  return benchmark ? legacy || benchmark === 'spinner' : state.prefs.hardwareAcceleration !== false
}
type UpdateState =
  | { status: '' | 'checking' | 'downloading' | 'failed' | 'current' | 'installing' }
  | { status: 'ready'; source: 'feed' }
  | { status: 'ready'; source: 'installer' | 'zip'; file: string; digest: string; tag: string }
let update: UpdateState = { status: '' }

function updateStatus() {
  return update.status === 'ready' && update.source !== 'feed'
    ? 'ready ' + update.source + ' ' + update.tag.slice(1)
    : update.status
}

function report(next: UpdateState) {
  update = next
  desktop?.signal({ type: 'updates', key: '', value: updateStatus() })
}

function startUpdates() {
  if (!canUpdate || test) return
  if (feed) {
    autoUpdater.on('error', () => report({ status: 'failed' }))
    autoUpdater.on('update-not-available', () => report({ status: 'current' }))
    autoUpdater.on('update-available', () => report({ status: 'downloading' }))
    autoUpdater.on('update-downloaded', () => report({ status: 'ready', source: 'feed' }))
    autoUpdater.setFeedURL({ url: feed })
  } else {
    discardUpdate()
    app.once('quit', () => {
      if (update.status !== 'installing') discardUpdate()
    })
  }
  void checkUpdate()
  const timer = setInterval(checkUpdate, 6 * 60 * 60 * 1000)
  app.once('before-quit', () => clearInterval(timer))
}

const setupFile = path.join(configDir, 'updates', 'TimelineDeck-Setup.exe')
const zipFile = path.join(configDir, 'updates', 'TimelineDeck.zip')
function discardUpdate() {
  for (const file of [setupFile, zipFile]) {
    try {
      fs.rmSync(file, { force: true })
    } catch {}
  }
}

async function prepareWindowsUpdate(): Promise<UpdateState> {
  const installed = fs.existsSync(path.join(installDir, 'unins000.exe'))
  const json = await fetchBytes(
    'https://api.github.com/repos/' + repository + '/releases?per_page=20',
    4 * 1024 ** 2,
    'error',
  )
  const asset = windowsAsset(repository, app.getVersion(), process.arch, installed, JSON.parse(json.toString()))
  if (!asset) return { status: 'current' }
  report({ status: 'downloading' })
  const file = installed ? setupFile : zipFile
  fs.mkdirSync(path.dirname(file), { recursive: true })
  discardUpdate()
  await downloadUpdate(asset, file)
  return { status: 'ready', source: installed ? 'installer' : 'zip', file, tag: asset.tag, digest: asset.digest }
}

async function checkUpdate() {
  if (!canUpdate || closing || !['', 'failed', 'current'].includes(update.status)) return updateStatus()
  report({ status: 'checking' })
  try {
    if (feed) autoUpdater.checkForUpdates()
    else report(await prepareWindowsUpdate())
  } catch {
    if (githubUpdates) discardUpdate()
    report({ status: 'failed' })
  }
  return updateStatus()
}

async function restartUpdated() {
  const ready = update
  if (ready.status !== 'ready' || closing) return update.status
  report({ status: 'installing' })
  try {
    if (ready.source === 'feed') autoUpdater.quitAndInstall()
    else if (ready.source === 'installer') {
      await verifyInstaller(ready.file, ready.digest)
      await launchDetached(ready.file, [
        '/SILENT',
        '/NORESTART',
        '/NOCLOSEAPPLICATIONS',
        '/UPDATEPID=' + process.pid,
        '/DIR=' + installDir,
      ])
      app.quit()
    } else {
      const bytes = await fs.promises.readFile(ready.file)
      const dest = fs.mkdtempSync(path.join(app.getPath('downloads'), 'TimelineDeck-' + ready.tag + '-'))
      try {
        const root = await unpackPortable(bytes, ready.digest, dest, originalFs)
        if (!fs.existsSync(path.join(root, 'resources', 'app.asar'))) throw Error('Invalid app bundle')
        const exe = path.join(root, portableExecutable)
        shell.showItemInFolder(exe)
        app.relaunch({ execPath: exe, args: [] })
      } catch (error) {
        fs.rmSync(dest, { recursive: true, force: true })
        throw error
      }
      discardUpdate()
      app.quit()
    }
  } catch {
    if (githubUpdates) discardUpdate()
    report({ status: 'failed' })
  }
  return update.status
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
  function takeFirstLogin() {
    if (!firstLogin || setup || (test && !process.argv.includes('--first-login'))) return false
    writeSettings(file, state, storage)
    firstLogin = false
    hasStorage = true
    return true
  }
  handle('boot', (sender): Boot => ({
    firstLogin: !sender.panel && takeFirstLogin(),
    ...(desktop?.snapshot(sender) ?? { state, open: [], revision: 0 }),
    panel: sender.panel,
    avatars: desktop?.avatars ?? {},
    limits: desktop?.sessions.limits.readings(Date.now()) ?? [],
    demoPosts: desktop?.posts ?? [],
    idle: !setup && isSystemIdle(state.prefs.idleMinutes),
    maximized: sender.placement?.isMaximized() ?? false,
    fullscreen: sender.placement?.isFullscreen() ?? false,
    warning,
    info: {
      hideLoadedPlaceholder,
      clientCaption: isWindows,
      // App commands park a deck or close all of them; native traffic lights do neither.
      deckControls: isMac,
      dark: dark(),
      english: !app.getLocale().startsWith('ja'),
      data: configDir,
      settingsFile: file,
      storage,
      setup,
      storageError,
      version: app.getVersion(),
      arch: process.arch,
      runtime: { name: 'Electron', version: process.versions.electron },
      browsers: isWindows ? browsers.choices() : undefined,
      feed: canUpdate,
      packageManager: winget?.name,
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
    if (!isWindows || !desktop) return null
    const chosen = await dialog.showOpenDialog(win, {
      title: english() ? 'Choose a browser executable (.exe)' : 'ブラウザの実行ファイル（.exe）を選択',
      properties: ['openFile'],
      filters: [{ name: english() ? 'Browser' : 'ブラウザ', extensions: Browsers.extensions }],
    })
    if (chosen.canceled) return null
    const id = browsers.select(chosen.filePaths[0])
    if (!id) throw Error('Invalid browser')
    desktop.signal({ type: 'browsers', key: '', value: JSON.stringify(browsers.choices()) })
    return id
  })
  handle('downloads', ({ win }, action) => downloads(win, action))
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
      const settings = firstLogin && !restore ? { ...restored, firstLogin: true } : restored
      writeSettings(file, settings, next, true)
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
      next = sharedSettings(next, state)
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
  ipcMain.on('sync', (e, layout) => {
    const sender = local(e)
    if (sender) void manager.sync(sender, layout).catch((err) => console.error('Layout:', err.message))
  })
  ipcMain.on('command', (e, key, action) => local(e)?.views?.command(key, action))
  ipcMain.on('post-menu', (e, selection, body, author, tile) => {
    local(e)?.views?.showPostMenu(
      { text: selection || body, body, author: selection ? '' : author },
      undefined,
      tile,
    )
  })
  handle('menu', (sender, items) => sender.views?.deckMenu(items) ?? null)
  if (test) handle('seed', (_, next) => manager.seed(next))
  handle('change', (sender, deck, change) => manager.change(sender, deck, change))
  ipcMain.on('drag-tile', (event, deck, point) => {
    const sender = local(event)
    if (sender) manager.dragTile(sender, deck, point)
  })
  handle('drop-tile', (sender, deck, tile, point) => manager.dropTile(sender, deck, tile, point))
  handle('navigate', (sender, id, separate) => manager.navigate(sender, id, separate))
  handle('panel', (sender, panel) => manager.panel(sender, panel))
  handle('demo', (sender, post, action) => manager.demo(sender, post, action))
  handle('open', (sender, url, profile, shift, tile) =>
    manager.openLink(sender, url, profile, { type: 'preferred', shift, tile }),
  )
  handle('web-address', (sender, tile, url, shift) => manager.webAddress(sender, tile, url, shift))
  handle('extension-popup', (sender, tile, key, anchor) => manager.extensionPopup(sender, tile, key, anchor))
  handle('extensions', (sender, cmd: AddonCommand) => manager.addons(cmd, english(), sender.win))
  handle('tools', async (sender, action: string, shift?: boolean) => {
    const { win, placement } = sender
    if (action === 'chrome-store') {
      const opened = await manager.openLink(
        sender,
        'https://chromewebstore.google.com/category/extensions',
        undefined,
        { type: 'web', shift },
      )
      if (!opened) throw Error('Could not open Chrome Web Store')
      return
    }
    if (action === 'quit') return app.quit()
    if (action === 'minimize') return placement ? manager.minimize(sender) : win.minimize()
    if (action === 'maximize') return placement?.toggle()
    if (action === 'fullscreen') return placement?.toggleFullscreen()
    if (action === 'drag-window') return placement?.drag?.()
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
        await manager.openLink(
          sender,
          'https://github.com/' + repository + '/issues/new?body=' + encodeURIComponent(text + '\n\n'),
          undefined,
          { type: 'preferred', shift },
        )
      return 'copied'
    }
    if (action === 'update-status') return updateStatus()
    if (action === 'updates') return checkUpdate()
    if (action === 'restart') return restartUpdated()
    if (action === 'package-update' && winget) {
      const choice = await dialog.showMessageBox(win, {
        message: english()
          ? 'Quit TimelineDeck and update using ' + winget.name + '?'
          : 'アプリを終了して、Windows の更新ツール（' + winget.name + '）で更新しますか？',
        detail:
          (english()
            ? 'Reopen TimelineDeck after the update finishes.\n\nPackage: '
            : '更新が終わったら、もう一度アプリを開いてください。\n\n対象: ') + winget.id,
        buttons: english() ? ['Cancel', 'Update'] : ['キャンセル', '更新'],
        cancelId: 0,
        defaultId: 0,
      })
      if (choice.response === 1) {
        await winget.upgrade()
        app.quit()
      }
    }
    return ''
  })
  await manager.start()
  startUpdates()
  manager.checkExtensionUpdates(english())
  const extensionTimer = setInterval(() => manager.checkExtensionUpdates(english()), 10 * 60 * 1000)
  app.once('before-quit', () => clearInterval(extensionTimer))
}
if (!app.requestSingleInstanceLock()) {
  if (installer && !test)
    dialog.showErrorBox(
      'TimelineDeck',
      '実行中のアプリで「設定」→「データ管理」→「保存先と設定の復元」を開いてください。\nOpen Settings → Data → Storage and restore in the running app.',
    )
  app.quit()
} else {
  if (isWindows) app.setAppUserModelId('htanaka1234.TimelineDeck')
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
  state = sharedSettings(readState())
  // Electron accepts this only before it is ready.
  if (!useHardware()) app.disableHardwareAcceleration()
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
  if (isMac) {
    app.on('activate', () => desktop?.activateFromDock())
  }
  app
    .whenReady()
    .then(() => {
      // Read before the GPU process starts. Without a usable GPU, Chromium turns acceleration off by itself.
      if (test) Object.assign(globalThis, { testHardware: app.isHardwareAccelerationEnabled() })
      return launch()
    })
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
