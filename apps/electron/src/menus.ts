import { Menu, type BrowserWindow, type MenuItemConstructorOptions, type WebContents } from 'electron'
import type { MenuItem } from '@timelinedeck/core/menus'

export function menuTemplate<Action>(
  items: MenuItem<Action>[],
  run: (action: Action) => void,
): MenuItemConstructorOptions[] {
  return items.map(({ label, enabled, checked, action, items }) => {
    if (!label) return { type: 'separator' }
    if (items) return { label, enabled, submenu: menuTemplate(items, run) }
    return {
      label,
      enabled,
      type: checked === undefined ? 'normal' : 'checkbox',
      checked,
      click: () => {
        if (action !== undefined) run(action)
      },
    }
  })
}

// Chromium shows no menu of its own for text fields in Electron.
export function trackEditMenu(wc: WebContents, window: () => BrowserWindow, english: () => boolean) {
  wc.on('context-menu', (_event, { isEditable, editFlags, selectionText }) => {
    if (!isEditable || window().isDestroyed()) return
    const en = english()
    const { canCut, canCopy, canPaste, canSelectAll } = editFlags
    const selected = !!selectionText
    Menu.buildFromTemplate([
      { label: en ? 'Cut' : '切り取り', enabled: canCut && selected, click: () => wc.cut() },
      { label: en ? 'Copy' : 'コピー', enabled: canCopy && selected, click: () => wc.copy() },
      {
        label: en ? 'Paste' : '貼り付け',
        enabled: canPaste,
        click: () => wc.paste(),
      },
      { type: 'separator' },
      { label: en ? 'Select all' : 'すべて選択', enabled: canSelectAll, click: () => wc.selectAll() },
    ]).popup({ window: window() })
  })
}
