import { BrowserWindow, screen } from 'electron'
import path from 'node:path'

// Only the local deck renderer can create a panel. X views have their own
// deny-by-default window handler and never receive the deck's preload API.
const sizes: Record<string, [number, number]> = {
  settings: [800, 680],
  storage: [660, 700],
  help: [540, 560],
  add: [570, 630],
  decks: [520, 460],
  edit: [555, 680],
  login: [660, 786],
  search: [690, 760],
  compose: [660, 640],
  detail: [540, 660],
  picture: [900, 720],
}

export class PanelWindows {
  readonly children = new Map<string, BrowserWindow>()
  constructor(
    private main: BrowserWindow,
    test: boolean,
    onClose: (win: BrowserWindow) => void,
  ) {
    const wc = main.webContents
    wc.setWindowOpenHandler(({ url, frameName }) => {
      const key = frameName.slice(5)
      const kind = key.startsWith('edit-') ? 'edit' : key
      if (url !== 'about:blank' || !frameName.startsWith('deck-') || !Object.hasOwn(sizes, kind))
        return { action: 'deny' }
      const bounds = main.getBounds()
      const work = screen.getDisplayMatching(bounds).workArea
      const [w, h] = sizes[kind]
      const width = Math.min(w, work.width),
        height = Math.min(h, work.height)
      const offset = (this.children.size % 5) * 24
      const x = Math.max(
        work.x,
        Math.min(work.x + work.width - width, bounds.x + Math.round((bounds.width - width) / 2) + offset),
      )
      const y = Math.max(
        work.y,
        Math.min(work.y + work.height - height, bounds.y + Math.round((bounds.height - height) / 2) + offset),
      )
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: main,
          modal: false,
          frame: false,
          show: !test,
          alwaysOnTop: main.isAlwaysOnTop(),
          x,
          y,
          width,
          height,
          minWidth: Math.min(width, kind === 'settings' ? 680 : 480),
          minHeight: Math.min(height, 360),
          icon: path.join(__dirname, 'app.ico'),
          backgroundColor: main.getBackgroundColor(),
          webPreferences: {
            contextIsolation: true,
            sandbox: true,
            nodeIntegration: false,
            webSecurity: true,
            navigateOnDragDrop: false,
          },
        },
      }
    })
    wc.on('did-create-window', (child, { frameName }) => {
      const key = frameName.slice(5)
      this.children.set(key, child)
      child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      child.webContents.on('will-navigate', (e) => e.preventDefault())
      if (test) child.webContents.setBackgroundThrottling(false)
      child.once('close', () => {
        if (this.children.get(key) === child) this.children.delete(key)
        onClose(child)
      })
    })
  }
  setOnTop(value: boolean) {
    this.main.setAlwaysOnTop(value)
    for (const child of this.children.values()) child.setAlwaysOnTop(value)
  }
  get settings() {
    return this.children.get('storage') || this.children.get('settings') || this.main
  }
}

// Windows routes moves over a draggable caption to the non-client area,
// bypassing DOM pointer events. Keep hover and native move/snap independent.
export function watchCaption(win: BrowserWindow) {
  if (process.platform !== 'win32') return
  let moving = false
  const send = (value: string) => win.webContents.send('signal', { type: 'caption', key: '', value })
  win.hookWindowMessage(0x00a0, (hit) => {
    // WM_NCMOUSEMOVE
    if (moving || hit.readUInt32LE() !== 2) return // HTCAPTION
    const cursor = screen.getCursorScreenPoint()
    const bounds = win.getContentBounds()
    send(String(cursor.x - bounds.x))
  })
  win.hookWindowMessage(0x02a2, () => send('leave')) // WM_NCMOUSELEAVE
  win.hookWindowMessage(0x00a1, () => send('leave')) // WM_NCLBUTTONDOWN
  win.hookWindowMessage(0x0231, () => {
    moving = true
  }) // WM_ENTERSIZEMOVE
  win.hookWindowMessage(0x0232, () => {
    moving = false
  }) // WM_EXITSIZEMOVE
}
