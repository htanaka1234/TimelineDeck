import { useCallback, useSyncExternalStore, type ReactNode } from 'react'
import type { RefreshTimer } from '@timelinedeck/core/refresh'

// Refresh clocks tick every second in every tile. Keep the seconds outside the
// deck's state, so that a tick renders only the elements that show them.
const timers = new Map<string, RefreshTimer>()
const listeners = new Map<string, Set<() => void>>()

export function setCountdown(tile: string, timer: RefreshTimer) {
  timers.set(tile, timer)
  listeners.get(tile)?.forEach((notify) => notify())
}

// Whether the deck shows the same controls for both, apart from the seconds.
export const sameCountdown = (a: RefreshTimer | undefined, b: RefreshTimer) =>
  !!a &&
  a.base === b.base &&
  a.interval === b.interval &&
  a.refreshing === b.refreshing &&
  a.paused === b.paused &&
  !a.wait === !b.wait

export function Countdown({ tile, children }: { tile: string; children: (timer?: RefreshTimer) => ReactNode }) {
  const subscribe = useCallback(
    (notify: () => void) => {
      const tileListeners = listeners.get(tile) ?? new Set()
      listeners.set(tile, tileListeners.add(notify))
      return () => {
        tileListeners.delete(notify)
        if (!tileListeners.size) listeners.delete(tile)
      }
    },
    [tile],
  )
  return children(useSyncExternalStore(subscribe, () => timers.get(tile)))
}
