import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Profile } from './model'
import type { Post } from './demo'

export type Panel =
  | { mode: 'login'; profile: Profile; choose?: boolean; prompted?: boolean }
  | { mode: 'setup'; profile: Profile }
  | { mode: 'compose'; profile: string; deck: string; primary: string; reply?: Post }
  | { mode: 'search'; profile: string; url: string; prior?: boolean }
  | { mode: 'edit'; column: string }
  | { mode: 'settings'; page: number; edit?: Profile }
  | { mode: 'picture'; src: string }
  | { mode: 'detail'; post: string }
  | { mode: 'add'; profile: string }
  | { mode: 'decks' | 'help' | 'storage' }

export type PanelWindow = { key: string; panel: Panel; win: Window; body: HTMLElement }

function keyOf(panel: Panel) {
  if (panel.mode === 'setup') return 'login'
  if (panel.mode === 'edit') return 'edit-' + panel.column
  return panel.mode
}

// The local renderer owns the state. A portal keeps callbacks, unsaved forms
// and active account changes in sync without exposing IPC to another renderer.
export function usePanels() {
  const [windows, setWindows] = useState<PanelWindow[]>([])
  function open(panel: Panel) {
    const key = keyOf(panel)
    const current = windows.find((w) => w.key === key && !w.win.closed)
    const win = current?.win || window.open('about:blank', 'deck-' + key, 'popup')
    if (!win) return
    if (!current) {
      win.document.head.append(document.querySelector('link[rel=stylesheet]')!.cloneNode())
      win.document.body.className = 'panel-window'
    }
    win.focus()
    const entry = { key, panel, win, body: win.document.body }
    setWindows((old) => [...old.filter((w) => w.key !== key), entry])
  }
  function remove(panel: Panel) {
    setWindows((old) => old.filter((w) => w.key !== keyOf(panel)))
  }
  return { windows, open, remove }
}

export function PanelContents({
  entry,
  en,
  dark,
  fontSize,
  close,
  keydown,
  children,
}: {
  entry: PanelWindow
  en: boolean
  dark: boolean
  fontSize?: number
  close: () => void
  keydown: (event: KeyboardEvent) => void
  children: ReactNode
}) {
  const { win, body } = entry
  const onClose = useRef(close)
  onClose.current = close
  useLayoutEffect(() => {
    const unload = () => onClose.current()
    win.addEventListener('pagehide', unload)
    return () => {
      win.removeEventListener('pagehide', unload)
      if (!win.closed) win.close()
    }
  }, [win])
  useLayoutEffect(() => {
    if (win.closed) return
    const doc = body.ownerDocument
    doc.documentElement.lang = en ? 'en' : 'ja'
    doc.documentElement.dataset.theme = dark ? 'dark' : 'light'
    doc.documentElement.style.setProperty('--post-size', fontSize ? fontSize + 'px' : '')
    const title = doc.querySelector('h2')?.textContent || (en ? 'Media' : 'メディア')
    doc.title = title + ' · TimelineDeck'
    win.addEventListener('keydown', keydown)
    return () => win.removeEventListener('keydown', keydown)
  }, [win, body, en, dark, fontSize, keydown])
  return createPortal(children, body)
}
