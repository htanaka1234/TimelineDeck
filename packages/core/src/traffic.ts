import { defaultOperation, timelineOperation } from './refresh.ts'

// Which of X's requests the host watches and holds back. The host reads them
// from its own network hooks (Electron webRequest, WebView2 WebResourceRequested).

export type TimelineRequest = { operation?: string; detail: boolean }

// The same scope as Electron's webRequest filter: https://*.x.com/* and https://*.twitter.com/*.
export function isXTraffic(url: URL) {
  return url.protocol === 'https:' && /(?:^|\.)(?:x|twitter)\.com$/.test(url.hostname)
}

// Timeline reads from X only. Writes and sign-in traffic are never held.
export function timelineRequest(url: string, method: string): TimelineRequest | undefined {
  if (method !== 'GET' && method !== 'POST') return
  const parsed = URL.parse(url)
  if (!parsed || !isXTraffic(parsed)) return
  const path = parsed.pathname
  const operation = timelineOperation(path)
  const detail = /\/graphql\/[^/]+\/TweetDetail\/?$/i.test(path)
  if (operation || detail || /\/timelines?\/|\/statuses\/\w+_timeline\.json$/i.test(path))
    return { operation, detail }
}

// Home answers with either of its timelines, whichever tab X shows.
export function isHomeOperation(columnUrl: string, operation: string) {
  return defaultOperation(columnUrl) === 'HomeTimeline' && /^Home(?:Latest)?Timeline$/.test(operation)
}

// A column learns its operation from the first response at its base URL,
// unless its URL already names one.
export function adoptsOperation(columnUrl: string, operation: string) {
  return !defaultOperation(columnUrl) || isHomeOperation(columnUrl, operation)
}

// An empty response is still a successful attempt. Count only the expected
// operation of this exact column, never a sibling's traffic.
export function countsForColumn(columnUrl: string, current: string | undefined, operation: string) {
  return current === operation || isHomeOperation(columnUrl, operation)
}

export type TileTraffic = {
  paused: boolean
  idle: boolean
  column: boolean
  viewer: boolean
  expanded: boolean
  quoteVideo: boolean
}

// X also polls independently of our own timers. Hold its timeline reads while
// the app is paused, while an idle column waits, and while a post is open,
// except the post detail a quoted video needs.
export function holdsTimelineRequest(tile: TileTraffic, { detail }: TimelineRequest) {
  if (tile.paused || (tile.idle && tile.column)) return true
  if (tile.viewer || tile.expanded) return !(tile.viewer && tile.quoteVideo && detail)
  return false
}
