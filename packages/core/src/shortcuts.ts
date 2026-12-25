// Tooltips show the first key of each list.
export const defaultShortcuts = {
  compose: ['Ctrl+N', 'Ctrl+Shift+N'],
  search: ['Ctrl+K', 'F3', 'Ctrl+Shift+K', 'Ctrl+F3', 'Shift+F3', 'Ctrl+Shift+F3'],
  sidebar: ['F9', 'Ctrl+F9', 'Shift+F9', 'Ctrl+Shift+F9'],
  toolbar: ['F10', 'Ctrl+F10', 'Shift+F10', 'Ctrl+Shift+F10'],
  fullscreen: ['F11'],
  help: ['?'],
  quit: ['Ctrl+Q', 'Ctrl+Shift+Q'],
  left: ['Ctrl+ArrowLeft'],
  right: ['Ctrl+ArrowRight'],
  firstTile: ['Ctrl+Home', 'Ctrl+Shift+Home'],
  lastTile: ['Ctrl+End', 'Ctrl+Shift+End'],
  moveLeft: ['Ctrl+Shift+ArrowLeft'],
  moveRight: ['Ctrl+Shift+ArrowRight'],
  reload: ['F5', 'Shift+F5'],
  back: ['Backspace', 'Shift+Backspace'],
  top: ['Home', 'Shift+Home'],
  bottom: ['End', 'Shift+End'],
  newerHead: ['Ctrl+Shift+ArrowUp'],
  olderHead: ['Ctrl+Shift+ArrowDown'],
  previous: ['Ctrl+ArrowUp'],
  next: ['Ctrl+ArrowDown'],
  like: ['Ctrl+L', 'Ctrl+Shift+L'],
  find: ['Ctrl+F', 'Ctrl+Shift+F'],
  repost: ['Ctrl+R', 'Ctrl+Shift+R'],
  bookmark: ['Ctrl+B', 'Ctrl+Shift+B'],
  submit: ['Ctrl+Enter', 'Ctrl+Shift+Enter'],
  nextProfile: ['Ctrl+P'],
  previousProfile: ['Ctrl+Shift+P'],
} satisfies Record<string, string[]>

export type ShortcutAction = keyof typeof defaultShortcuts
// Only changed actions are stored. An empty list turns an action's keys off.
export type Shortcuts = Partial<Record<ShortcutAction, string[]>>

export const shortcutActions = Object.keys(defaultShortcuts) as ShortcutAction[]
export const maxShortcutKeys = 8

// These also run while a text field has the focus.
const whileEditing = new Set<ShortcutAction>([
  'compose',
  'search',
  'sidebar',
  'toolbar',
  'fullscreen',
  'quit',
  'submit',
  'nextProfile',
  'previousProfile',
])
// These are used from a text field, or are read by the host before the page sees them.
const needsCommandKey = new Set<ShortcutAction>(['fullscreen', 'quit', 'submit', 'nextProfile', 'previousProfile'])

export type KeyInput = {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  isComposing: boolean
}

const named =
  /^(?:F(?:[1-9]|1\d|2[0-4])|Home|End|PageUp|PageDown|Insert|Delete|Backspace|Enter|Tab|Space|Arrow(?:Up|Down|Left|Right))$/

// The text stored for a key press, such as "Ctrl+Shift+ArrowUp". Empty when the key cannot be a shortcut.
// Keep in step with Combo in apps/lite/Shortcuts.cs.
export function keyCombo(e: KeyInput) {
  if (e.isComposing || e.altKey) return ''
  const letter = /^[a-z]$/i.test(e.key)
  const key = letter ? e.key.toUpperCase() : e.key === ' ' ? 'Space' : e.key
  if (!named.test(key) && !/^[^\s\p{C}]$/u.test(key)) return ''
  // A symbol such as "?" already depends on Shift, differently on each keyboard layout.
  const shift = e.shiftKey && (letter || named.test(key))
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (shift ? 'Shift+' : '') + key
}

function comboParts(combo: string) {
  const [, ctrl, shift, key] = /^(Ctrl\+)?(Shift\+)?(.+)$/u.exec(combo)!
  return { ctrl: !!ctrl, shift: !!shift, key }
}

// Keys that a text field needs: plain characters, caret movement and deletion.
function editsText(combo: string) {
  const { ctrl, key } = comboParts(combo)
  if (/^F\d+$/.test(key)) return false
  return !ctrl || /^(?:Home|End|Page|Arrow|Backspace|Delete|Insert)/.test(key)
}

export function shortcutProblem(action: ShortcutAction, combo: string): 'reserved' | 'command' | undefined {
  const { ctrl, key } = comboParts(combo)
  // Ctrl + 1-9 selects a tile. The letters are the usual editing commands.
  if (ctrl ? /^[1-9ACVXYZ]$/.test(key) : /^(?:Enter|Tab|Space|Arrow.+)$/.test(key)) return 'reserved'
  if (needsCommandKey.has(action) && editsText(combo)) return 'command'
}

function validCombo(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false
  const { ctrl, shift, key } = comboParts(value)
  return (
    value === keyCombo({ key, ctrlKey: ctrl, shiftKey: shift, metaKey: false, altKey: false, isComposing: false })
  )
}

export function validShortcuts(value: unknown): value is Shortcuts {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([action, keys]) =>
        Object.hasOwn(defaultShortcuts, action) &&
        Array.isArray(keys) &&
        keys.length <= maxShortcutKeys &&
        new Set(keys).size === keys.length &&
        keys.every((key) => validCombo(key) && !shortcutProblem(action as ShortcutAction, key)),
    )
  )
}

export function shortcutKeys(action: ShortcutAction, shortcuts?: Shortcuts): string[] {
  return shortcuts?.[action] ?? defaultShortcuts[action]
}

export function usesShortcut(action: ShortcutAction, e: KeyInput, shortcuts?: Shortcuts) {
  const combo = keyCombo(e)
  return !!combo && shortcutKeys(action, shortcuts).includes(combo)
}

export function shortcutOwners(action: ShortcutAction, keys: string[], shortcuts?: Shortcuts) {
  return shortcutActions.filter(
    (other) => other !== action && shortcutKeys(other, shortcuts).some((key) => keys.includes(key)),
  )
}

// One key runs one action, so assigning a key takes it from its previous owner.
export function assignShortcut(action: ShortcutAction, keys: string[], shortcuts?: Shortcuts): Shortcuts {
  const next: Shortcuts = { ...shortcuts, [action]: keys }
  for (const owner of shortcutOwners(action, keys, shortcuts))
    next[owner] = shortcutKeys(owner, shortcuts).filter((key) => !keys.includes(key))
  for (const name of Object.keys(next) as ShortcutAction[]) {
    if (JSON.stringify(next[name]) === JSON.stringify(defaultShortcuts[name])) delete next[name]
  }
  return next
}

export function keyAction(e: KeyInput, editing: boolean, shortcuts?: Shortcuts) {
  if (e.isComposing || e.altKey) return ''
  if (e.key === 'Escape') return 'escape'
  if (!editing && (e.ctrlKey || e.metaKey) && /^[1-9]$/.test(e.key)) return e.key
  const combo = keyCombo(e)
  if (!combo || (editing && editsText(combo))) return ''
  // The host handles fullscreen before the page receives the key.
  return (
    shortcutActions.find(
      (action) =>
        action !== 'fullscreen' &&
        (!editing || whileEditing.has(action)) &&
        shortcutKeys(action, shortcuts).includes(combo),
    ) ?? ''
  )
}

// WebView2 finds, prints or reloads the page with these once no action uses them.
export function browserCommand(e: KeyInput) {
  return /^(?:Ctrl\+)?(?:Shift\+)?(?:F3|F5)$|^Ctrl\+(?:Shift\+)?[FPR]$/.test(keyCombo(e))
}

const symbols: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
}
export function comboLabel(combo: string, separator = ' + ') {
  const { ctrl, shift, key } = comboParts(combo)
  return [ctrl && 'Ctrl', shift && 'Shift', symbols[key] ?? key].filter(Boolean).join(separator)
}

// For a tooltip. Only the first key is shown.
export function shortcutHint(action: ShortcutAction, shortcuts?: Shortcuts) {
  const [combo] = shortcutKeys(action, shortcuts)
  return combo ? comboLabel(combo, '+') : ''
}

export function ariaShortcuts(action: ShortcutAction, shortcuts?: Shortcuts) {
  const keys = shortcutKeys(action, shortcuts).map((combo) => {
    const { ctrl, shift, key } = comboParts(combo)
    return [ctrl && 'Control', shift && 'Shift', key === '+' ? 'Plus' : key].filter(Boolean).join('+')
  })
  return keys.join(' ') || undefined
}
