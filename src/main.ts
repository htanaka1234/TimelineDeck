import { app, BrowserWindow, Menu, ipcMain, nativeTheme, shell, dialog, autoUpdater, clipboard } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { initialState, validState, webUrl, type Boot, type State, type AddonCommand } from './model'
import { Extensions } from './extensions'
import { Views } from './views'
import { fetchBytes, githubRepo, portableAsset, unpackPortable } from './archive'

const index = path.join(__dirname, 'index.html')
const isWin = process.platform === 'win32'
const data = app.getPath('userData')
const file = path.join(data, 'deck.json')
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
const overlay = () => ({
  color: dark() ? '#0e1218' : '#f4f6f9',
  symbolColor: dark() ? '#b9c4d1' : '#323d4d',
  height: 55,
})
function readState() {
  if (fs.existsSync(file)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (validState(parsed)) return parsed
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
    const folder = path.join(app.getPath(ext === 'mp4' ? 'videos' : 'pictures'), 'My TweetDeck')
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
    const dest = fs.mkdtempSync(path.join(app.getPath('downloads'), 'MyTweetDeck-' + tag + '-'))
    // Preserve the running version and any files the user put beside it.
    const root = await unpackPortable(bytes, digest, dest)
    const exe = path.join(root, 'MyTweetDeck.exe')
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
  state = readState()
  Menu.setApplicationMenu(null)
  win = new BrowserWindow({
    width: 1510,
    height: 952,
    minWidth: 780,
    minHeight: 560,
    show: !test,
    backgroundColor: overlay().color,
    icon: path.join(__dirname, 'app.ico'),
    title: 'My TweetDeck',
    ...(isWin ? { titleBarStyle: 'hidden', titleBarOverlay: overlay() } : {}),
    webPreferences: {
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
  const extensions = new Extensions(path.join(data, 'extensions'), win)
  const views = new Views(win, extensions, open, saveMedia)
  const local = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) =>
    e.sender === wc && e.senderFrame === wc.mainFrame && e.senderFrame.url === pathToFileURL(index).href
  const handle = (channel: string, handler: (...args: any[]) => unknown) =>
    ipcMain.handle(channel, (e, ...args) => {
      if (!local(e)) throw Error('Invalid IPC source')
      return handler(...args)
    })
  const theme = () => {
    nativeTheme.themeSource = state.prefs.theme
    if (isWin && !win.isDestroyed()) win.setTitleBarOverlay(overlay())
  }
  nativeTheme.on('updated', () => {
    if (win.isDestroyed()) return
    if (isWin) win.setTitleBarOverlay(overlay())
    wc.send('signal', { type: 'theme', key: '', value: dark() ? 'dark' : 'light' })
  })
  theme()
  handle('boot', (): Boot => ({
    state,
    warning,
    info: {
      win: isWin,
      dark: dark(),
      english: !app.getLocale().startsWith('ja'),
      data,
      version: app.getVersion(),
      arch: process.arch,
      electron: process.versions.electron,
      edge: edge.profiles,
      feed: (!!feed && app.isPackaged) || portable,
      winget,
      repository,
    },
  }))
  handle('save', (value: State) => {
    if (!validState(value)) return false
    const before = state
    fs.writeFileSync(file + '.tmp', JSON.stringify(value, null, 2))
    fs.renameSync(file + '.tmp', file)
    state = value
    if (value.prefs.theme !== before.prefs.theme) theme()
    for (const p of before.profiles)
      if (!value.profiles.some((a) => a.id === p.id)) {
        void views.forget(p.id).catch(() => wc.send('signal', { type: 'clearFailed', key: '' }))
      }
    return true
  })
  ipcMain.on('sync', (e, layout) => {
    if (local(e)) void views.sync(layout).catch((err) => console.error('Layout:', err.message))
  })
  ipcMain.on('command', (e, key, action) => {
    if (local(e)) views.command(key, action)
  })
  handle('open', open)
  handle('extensions', async (cmd: AddonCommand) => {
    await Promise.all(state.profiles.map((p) => views.prepare(p.id)))
    return extensions.run(cmd, english())
  })
  handle('tools', async (action: string) => {
    if (action === 'notices') {
      const dest = path.join(data, 'notices.txt')
      fs.copyFileSync(path.join(__dirname, 'notices.txt'), dest)
      return shell.openPath(dest)
    }
    if (action === 'cancel-login') await views.cancelLogin(state.profiles.map((p) => p.id))
    if (action === 'folder') return shell.openPath(data)
    if (action === 'export') {
      const file = await dialog.showSaveDialog(win, {
        defaultPath: 'my-tweet-deck.json',
        filters: [{ name: 'JSON', extensions: ['json'] }],
      })
      if (!file.canceled) {
        await fs.promises.writeFile(file.filePath, JSON.stringify(state, null, 2))
        return 'saved'
      }
    }
    if (action === 'feedback') {
      const text =
        'My TweetDeck ' +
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
  win.on('close', () => views.clear())
  wc.on('render-process-gone', () => views.clear())
  await win.loadFile(index)
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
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
  app.on('window-all-closed', () => app.quit())
}
