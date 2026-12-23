import { tickRefresh } from '@timelinedeck/core/auto-refresh'
import { watchesUnread } from '@timelinedeck/core/layout'
import { atBase } from '@timelinedeck/core/model'
import { defaultOperation, pageReading, RateLimits, readLimit, RefreshClock } from '@timelinedeck/core/refresh'
import { monitoredOperation } from '@timelinedeck/core/tile-refresh'
import { adoptsOperation, countsForColumn, timelineRequest } from '@timelinedeck/core/traffic'

// This runs only in the trusted shell. The host supplies identity, time and exposure.
export function createRefresh() {
  const limits = new RateLimits()
  const tiles = new Map()
  const nativeUntil = new Map()
  return (input) => {
    const { sender, profile, url, now, type } = input
    if (type === 'limits') return limits.readings(now)
    const target = tiles.get(sender) ?? { clock: new RefreshClock(), profile, missedUpdates: 0 }
    const bookmarks = input.sharedTimeline && new URL(url).pathname === '/i/bookmarks'
    if (bookmarks) target.operation = 'Bookmarks'
    if (target.inFlight && (type === 'finish' || type === 'close' || type === 'reopen')) {
      limits.end(target.inFlight, sender)
      target.inFlight = undefined
    }
    if (type === 'close') return tiles.delete(sender)
    tiles.set(sender, target)
    if (type === 'started' || type === 'matches') {
      const operation = timelineRequest(input.path, input.method)?.operation
      const matches = !!operation && countsForColumn(url, target.operation, operation)
      if (matches && type === 'started') {
        target.missedUpdates = 0
        // Keep the automatic slot past the four-second gesture timeout until
        // the matching network cycle ends, including cancellation or failure.
        if (target.clock.refreshing && !target.inFlight) {
          target.inFlight = profile + '/' + target.operation
          limits.begin(target.inFlight, sender, sender)
        }
      }
      return matches
    }
    if (type === 'wheel') {
      if (monitoredOperation(target.operation)) target.missedUpdates++
      return
    }
    if (type === 'attempt') {
      if (!monitoredOperation(target.operation)) return false
      if (input.step !== 'tab' && target.missedUpdates >= 2) {
        target.missedUpdates = 0
        return true
      }
      if (input.step !== 'capture') target.missedUpdates++
      return false
    }
    if (type === 'finish') return target.clock.complete(now)
    if (type === 'park') return target.clock.park(input.seconds, now)
    if (type === 'resume') return target.clock.resume(now)
    if (type === 'reopen') {
      if (input.seconds > 0 && !watchesUnread({ mode: 'column', url }) && !target.clock.refreshing) {
        const timer = target.clock.resume(now)
        if (timer) return timer
      }
      tiles.delete(sender)
      return null
    }
    if (type === 'pause') return target.clock.pause()
    if (type === 'response' || type === 'page') {
      let reading, operation
      if (type === 'response') {
        operation = timelineRequest(input.path, input.method)?.operation
        if (!operation) return
        reading = readLimit(input.headers, input.status, now)
      } else {
        reading = pageReading(input.reading, now)
        if (!reading) return
        operation = reading.operation
      }
      const key = profile + '/' + operation
      if (type === 'response') {
        if (!bookmarks && adoptsOperation(url, operation)) target.operation = operation
        if (reading) {
          nativeUntil.set(key, reading.reset)
          limits.record(key, sender, reading, now)
        } else if (input.status === 429) {
          limits.observePage(
            key,
            sender,
            {
              operation,
              status: 429,
              reset: Number(input.headers['x-rate-limit-reset']?.[0]) * 1000,
            },
            now,
          )
        } else return
      } else {
        if (nativeUntil.get(key) > now && reading.status !== 429) return
        if (!limits.observePage(key, sender, reading, now)) return
      }
      return limits.readings(now)
    }
    if (type !== 'tick' && type !== 'manual') return
    const { display, reserve, available, state, unreadPending } = input
    limits.setReservePercent(reserve)
    target.spec = { profile, url, display, mode: 'column', sharedTimeline: input.sharedTimeline }
    target.operation ??=
      defaultOperation(url, display.homeTab) ??
      { '/notifications': 'NotificationsAll', '/notifications/mentions': 'NotificationsMentions' }[
        new URL(url).pathname
      ]
    if (type === 'manual')
      return input.sharedTimeline && atBase(input.location, url) && !limits.blocked(profile + '/' + target.operation, now)
        ? 'reload'
        : undefined
    target.unreadPending = unreadPending
    return tickRefresh(target, {
      now,
      sender,
      state,
      limits,
      available: available && reserve !== 100 && atBase(input.location, url),
      readActiveDemand() {
        let demand = 0
        for (const entry of tiles.values()) {
          if (entry.profile === profile && entry.operation === target.operation) demand += entry.clock.demand
        }
        return demand
      },
    })
  }
}
