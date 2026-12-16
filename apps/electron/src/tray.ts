import { app, BaseWindow, ImageView, Menu, nativeImage, screen, systemPreferences, Tray } from 'electron'
import path from 'node:path'
import type { State } from '@timelinedeck/core/model'
import { windowHelpers } from '@timelinedeck/platform/window'
import { isWindows } from '@timelinedeck/platform/native'
import { nativeResources } from './environment'

export class DeckTray {
  private readonly icon = new Tray(path.join(__dirname, isWindows ? 'app.ico' : 'mark-16.png'))
  private signature = ''
  private menu?: Menu
  constructor(
    private open: (id: string) => void,
    private settings: () => void,
    private restore: () => void,
  ) {
    this.icon.setToolTip('TimelineDeck')
    if (isWindows) {
      windowHelpers(nativeResources).detachTrayIME()
      // Take the anchor before Electron gives the tray host foreground focus.
      this.icon.on('right-click', () => this.icon.popUpContextMenu(this.menu, screen.getCursorScreenPoint()))
    }
    this.icon.on('double-click', restore)
    app.once('will-quit', () => this.icon.destroy())
  }
  update(state: State) {
    const lang = state.prefs.language
    const en = lang === 'en' || (lang === 'system' && !app.getLocale().startsWith('ja'))
    const decks = state.decks.map(({ id, title }) => ({ id, title }))
    const signature = JSON.stringify([en, decks])
    if (signature === this.signature) return
    this.signature = signature
    this.menu = Menu.buildFromTemplate([
      { label: en ? 'Restore deck windows' : 'デッキウィンドウを復元', click: this.restore },
      { type: 'separator' },
      ...decks.map(({ id, title }) => ({
        label: (title || (en ? 'Main deck' : 'メインデッキ')).replaceAll('&', '&&'),
        click: () => this.open(id),
      })),
      { type: 'separator' },
      { label: en ? 'Settings' : '設定', click: this.settings },
      { label: en ? 'Quit TimelineDeck' : 'TimelineDeck を終了', click: () => app.quit() },
    ])
    if (!isWindows) this.icon.setContextMenu(this.menu)
  }
  target() {
    const b = this.icon.getBounds()
    if (b.width && b.height) return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    // Explorer may not report a rectangle for icons in the overflow menu.
    const work = screen.getPrimaryDisplay().workArea
    return { x: work.x + work.width - 36, y: work.y + work.height }
  }
}

// A native image only. No renderer, screenshot, focus change or resizing of X.
export function glide(from: Electron.Rectangle, destination: Electron.Point) {
  if (systemPreferences.getAnimationSettings().prefersReducedMotion) return
  const x = from.x + from.width / 2,
    y = from.y + from.height / 2
  const icon = new ImageView()
  icon.setImage(nativeImage.createFromPath(path.join(__dirname, 'mark-64.png')))
  const ghost = new BaseWindow({
    width: 32,
    height: 32,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    resizable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
  })
  ghost.setIgnoreMouseEvents(true)
  ghost.contentView.addChildView(icon)
  const start = performance.now()
  function frame() {
    if (ghost.isDestroyed()) return
    const t = (performance.now() - start) / 180
    if (t >= 1) return ghost.destroy()
    const p = 1 - (1 - t) ** 2
    const inset = Math.round(p * 8)
    icon.setBounds({ x: inset, y: inset, width: 32 - 2 * inset, height: 32 - 2 * inset })
    ghost.setPosition(Math.round(x + (destination.x - x) * p) - 16, Math.round(y + (destination.y - y) * p) - 16)
    ghost.setOpacity(0.86 * (1 - t * t))
    setTimeout(frame, 15)
  }
  frame()
  ghost.showInactive()
}
