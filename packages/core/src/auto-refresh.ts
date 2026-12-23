import { followsTimeline, type Mount } from './model.ts'
import { watchesUnread } from './layout.ts'
import type { RateLimits, RefreshClock, RefreshTimer } from './refresh.ts'

export type RefreshTarget = {
  spec: Mount
  clock: RefreshClock
  operation?: string
  missedUpdates: number
  unreadPending?: number
}

type Tick = {
  state: string
  available: boolean
  sender: number
  now: number
  limits: RateLimits
  readActiveDemand: () => number
}

export function tickRefresh(
  { spec, clock, operation, missedUpdates, unreadPending }: RefreshTarget,
  { state, available, sender, now, limits, readActiveDemand }: Tick,
): { timer?: RefreshTimer; command?: 'reload' | 'retry-timeline' | 'refresh-timeline' } {
  const active = available && (state === 'ready' || state === 'notice')
  const bucket = spec.profile + '/' + operation
  const permit = () => limits.take(bucket, sender, now)
  if (watchesUnread(spec)) return active && unreadPending && permit() ? { command: 'reload' } : {}

  const interval = spec.display.refreshSeconds
  clock.start(interval, active, now)
  if (!interval) return {}
  const { factor, wait } = limits.pace(bucket, readActiveDemand(), now)
  const { timer, run } = clock.update(factor, wait, state === 'notice' || state === 'pending', permit)
  if (!run) return { timer }
  if (spec.sharedTimeline || !followsTimeline(spec.url, interval)) return { timer, command: 'reload' }
  return { timer, command: missedUpdates === 1 ? 'retry-timeline' : 'refresh-timeline' }
}
