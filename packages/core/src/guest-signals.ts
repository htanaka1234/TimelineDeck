import { isHandle, xUrl, type PostMenuTarget } from './model.ts'
import type { Head } from './timeline-heads.ts'

// Messages from the guest script inside an X page to its host. The page can
// forge any of them on hosts without an isolated script world, so the host
// parses every message here before it acts on one.

export type IncrementalStep =
  'home' | 'notice' | 'capture' | 'short' | 'tab' | 'image' | 'ready' | 'filtering' | 'done'
export type ProfileSignal = 'profile-preview' | 'profile-follow' | 'profile-unfollow'

export type GuestSignal =
  | { type: 'rendered'; value: boolean }
  | { type: 'region-requests'; value: unknown }
  | { type: 'post-menu'; value: PostMenuTarget }
  | { type: 'wheel-focus' | 'snooze-change' | 'reading' }
  // An empty handle closes the card.
  | { type: ProfileSignal; value: string }
  | { type: 'resize-column'; value: string }
  | { type: 'refresh-tick'; value: string }
  | { type: 'head-buttons'; value: string }
  | { type: 'heads'; value: Head[] }
  | { type: 'notifications-increased'; value: number }
  | { type: 'incremental'; cover: 'dom' | 'image'; value: IncrementalStep }
  | { type: 'pointed' | 'quote-video' | 'expand'; value: boolean }
  | { type: 'editing'; value?: 'draft' | 'dialog' }
  | { type: 'auth-options' | 'identity' | 'avatar' | 'listName'; value: string }
  | { type: 'external' | 'prior' | 'drop'; value: string }
  | { type: 'key' | 'focus' | 'wheel' | 'auto'; value: string }

// What the guest sends over the wire: a type and one string, or a post-menu target.
export type GuestSignalType = Exclude<GuestSignal['type'], 'incremental'> | 'incremental' | 'incremental-dom'

const steps = new Set<string>(['home', 'notice', 'capture', 'short', 'tab', 'image', 'ready', 'filtering', 'done'])
const avatar = /^\w{1,15} (?:data:image\/png;base64,[A-Za-z0-9+/]+={0,2})?$/

function parseHeads(value: string) {
  try {
    const rows: unknown = JSON.parse(value)
    if (
      Array.isArray(rows) &&
      rows.length <= 4 &&
      rows.every((row) => typeof row?.id === 'string' && row.id.length <= 64 && Number.isSafeInteger(row.y))
    )
      return rows as Head[]
  } catch {}
}

export function parseGuestSignal(type: unknown, value: unknown): GuestSignal | undefined {
  if (type === 'rendered') return { type, value: value === '1' }
  if (type === 'post-menu') return value && typeof value === 'object' ? { type, value } : undefined
  if (typeof value !== 'string' || value.length > 8192) return
  switch (type) {
    case 'region-requests':
      try {
        return { type, value: JSON.parse(value) }
      } catch {
        return
      }
    case 'wheel-focus':
    case 'snooze-change':
    case 'reading':
      return { type }
    case 'profile-preview':
    case 'profile-follow':
    case 'profile-unfollow':
    case 'refresh-tick':
    case 'key':
    case 'focus':
    case 'wheel':
    case 'auto':
    case 'auth-options':
      return { type, value }
    case 'resize-column':
      return /^(?:start|cancel|(?:move|end):-?\d{1,7})$/.test(value) ? { type, value } : undefined
    case 'head-buttons':
      return /^u?d?$/.test(value) ? { type, value } : undefined
    case 'heads': {
      const rows = parseHeads(value)
      return rows && { type, value: rows }
    }
    case 'notifications-increased': {
      const count = Number(value)
      return Number.isSafeInteger(count) && count > 0 ? { type, value: count } : undefined
    }
    case 'incremental':
    case 'incremental-dom':
      return steps.has(value)
        ? {
            type: 'incremental',
            cover: type === 'incremental-dom' ? 'dom' : 'image',
            value: value as IncrementalStep,
          }
        : undefined
    case 'pointed':
    case 'quote-video':
    case 'expand':
      return { type, value: value === '1' }
    case 'editing':
      return { type, value: value === 'draft' || value === 'dialog' ? value : undefined }
    case 'identity':
      return isHandle(value) ? { type, value } : undefined
    case 'avatar':
      return avatar.test(value) ? { type, value } : undefined
    case 'listName':
      return value.length && value.length <= 160 ? { type, value } : undefined
    case 'external':
    case 'prior':
    case 'drop': {
      const url = xUrl(value)
      return url ? { type, value: url } : undefined
    }
  }
}
