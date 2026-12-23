// Only keep numeric limits, keyed by account and operation. No requests or cookies are stored.
type Headers = Record<string, string[]>
export type Limit = { limit: number; remaining: number; reset: number }
type ObservedLimit = Limit & { windowStart: number }
export type RateReading = ObservedLimit & { profile: string; operation: string }
type Budget = ObservedLimit & {
  pending: Map<number, number>
  inFlight: Set<number>
  deferred: Set<number>
  demand: number
  factor: number
  next: number
}

export function timelineOperation(path: string) {
  if (path.endsWith('/notifications/all.json')) return 'NotificationsAll'
  if (path.endsWith('/notifications/mentions.json')) return 'NotificationsMentions'
  return (
    path.match(
      /\/graphql\/[^/]+\/(\w*Timeline|UserTweets\w*|UserMedia|Bookmarks|Likes|Notifications\w*)\/?$/i,
    )?.[1] ?? (path.endsWith('/home_timeline.json') ? 'HomeTimeline' : undefined)
  )
}
export function defaultOperation(url: string, homeTab?: 'forYou' | 'following') {
  const path = new URL(url).pathname
  if (path === '/home') return homeTab === 'following' ? 'HomeLatestTimeline' : 'HomeTimeline'
  if (path === '/search') return 'SearchTimeline'
  if (/^\/i\/lists\/\d+\/?$/.test(path)) return 'ListLatestTweetsTimeline'
}

export function readLimit(headers: Headers, status: number, now: number): Limit | undefined {
  const number = (name: string) => {
    const raw = Object.entries(headers)
      .find(([key]) => key.toLowerCase() === 'x-rate-limit-' + name)?.[1]?.[0]
      ?.trim()
    return raw && /^\d+$/.test(raw) ? Number(raw) : NaN
  }
  const limit = number('limit')
  const remaining = status === 429 ? 0 : number('remaining')
  const reset = number('reset') * 1000
  if (
    ![limit, remaining, reset].every(Number.isSafeInteger) ||
    limit < 1 ||
    remaining < 0 ||
    remaining > limit ||
    reset <= now
  )
    return
  return { limit, remaining, reset }
}

export type PageReading = { operation: string; status: number } & Partial<Limit>

export function pageReading(value: unknown, now: number): PageReading | undefined {
  if (!value || typeof value !== 'object' || !('operation' in value) || !('status' in value)) return
  const { operation, status } = value
  if (
    typeof operation !== 'string' ||
    !/^\w{1,128}$/.test(operation) ||
    typeof status !== 'number' ||
    !Number.isInteger(status) ||
    (status !== 429 && (status < 200 || status >= 300))
  )
    return
  const sample = pageLimit(value, status, now)
  if (sample) return { operation, status, ...sample }
  if (
    status === 429 &&
    'reset' in value &&
    typeof value.reset === 'number' &&
    Number.isSafeInteger(value.reset) &&
    value.reset > now &&
    value.reset <= now + 86400000
  )
    return { operation, status, reset: value.reset }
  return { operation, status }
}

function pageLimit(value: object, status: number, now: number) {
  if (!('limit' in value && 'remaining' in value && 'reset' in value)) return
  const { limit, remaining, reset } = value
  if (
    typeof limit !== 'number' ||
    typeof remaining !== 'number' ||
    typeof reset !== 'number' ||
    ![limit, remaining, reset].every(Number.isSafeInteger) ||
    limit < 1 ||
    remaining < 0 ||
    remaining > limit ||
    reset <= now ||
    reset > now + 86400000
  )
    return
  return { limit, remaining: status === 429 ? 0 : remaining, reset }
}

export const defaultRateReservePercent = 50

// Share the whole-request rounding rule between pacing and both sidebar meters.
export function rateBudget(limit: number, remaining: number, percent: number) {
  const reserved = Math.ceil((limit * percent) / 100)
  return { reserved, capacity: limit - reserved, available: Math.max(0, remaining - reserved) }
}

export class RateLimits {
  private pauses = new Map<string, { until: number; delay: number }>()
  private buckets = new Map<string, Budget>()
  readings(now: number) {
    const readings: RateReading[] = []
    for (const [key, { limit, remaining, reset, windowStart }] of this.buckets) {
      if (reset <= now) continue
      const [profile, operation] = key.split('/')
      readings.push({ profile, operation, limit, remaining, reset, windowStart })
    }
    return readings
  }
  private reservePercent = defaultRateReservePercent
  setReservePercent(percent: number) {
    if (percent === this.reservePercent) return
    this.reservePercent = percent
    // Reprice the existing window without forgetting any outstanding requests.
    for (const b of this.buckets.values()) {
      b.demand = 0
      b.factor = 1
    }
  }
  private available(b: Limit) {
    return rateBudget(b.limit, b.remaining, this.reservePercent).available
  }
  // Convert a short-lived input reservation into a request that stays counted
  // until X responds, even if the response takes longer than the refresh interval.
  begin(key: string, request: number, sender: number | undefined) {
    const b = this.buckets.get(key)
    if (!b) return
    if (sender !== undefined) b.pending.delete(sender)
    b.inFlight.add(request)
  }
  end(key: string, request: number) {
    this.buckets.get(key)?.inFlight.delete(request)
  }
  observePage(key: string, sender: number, value: unknown, now: number) {
    const reading = pageReading(value, now)
    if (!reading || reading.operation !== key.split('/')[1]) return false
    const { status, limit, remaining, reset } = reading
    const pause = this.pauses.get(key)
    const sample =
      limit !== undefined && remaining !== undefined && reset !== undefined
        ? { limit, remaining, reset }
        : undefined
    if (status === 429 && !sample) {
      if (pause && pause.until > now && (!reset || reset <= pause.until)) return false
      const delay = Math.min((pause?.delay ?? 30000) * 2, 900000)
      this.pauses.set(key, { until: reset ?? now + delay, delay })
      return true
    }
    if (pause && now >= pause.until) this.pauses.delete(key)
    return !!this.record(key, sender, sample, now, 'page') || (!!pause && now >= pause.until)
  }
  // Manual refreshes may use reserved capacity, but never a known empty budget.
  blocked(key: string, now: number) {
    const b = this.buckets.get(key)
    return (this.pauses.get(key)?.until ?? 0) > now || (!!b && b.reset > now && b.remaining === 0)
  }
  exhausted(key: string, now: number) {
    if ((this.pauses.get(key)?.until ?? 0) > now) return true
    const b = this.buckets.get(key)
    return this.reservePercent === 100 || (!!b && b.reset > now && !this.available(b))
  }
  observe(key: string, sender: number | undefined, headers: Headers, status: number, now: number) {
    return this.record(key, sender, readLimit(headers, status, now), now)
  }
  record(
    key: string,
    sender: number | undefined,
    reading: Limit | undefined,
    now: number,
    source: 'native' | 'page' = 'native',
  ) {
    const old = this.buckets.get(key)
    const sample = reading && { ...reading }
    if (!sample || (old && sample.reset < old.reset)) return
    if (source === 'page' && old && old.reset > now) {
      // Page reports may tighten an active budget, never replenish it.
      sample.remaining = Math.min(sample.remaining, old.remaining)
      sample.limit = Math.max(sample.limit, old.limit)
    }
    const pending = old?.pending ?? new Map<number, number>()
    if (sender !== undefined) pending.delete(sender)
    // Responses can arrive in reverse order. Only a new window can replenish the allowance.
    let windowStart = now
    if (old && old.reset === sample.reset) {
      sample.remaining = Math.min(old.remaining, sample.remaining)
      windowStart = old.windowStart
    } else if (old && old.reset <= now) {
      windowStart = old.reset
    }
    this.buckets.set(key, {
      ...sample,
      windowStart,
      pending,
      inFlight: old?.inFlight ?? new Set(),
      deferred: old?.deferred ?? new Set(),
      demand: 0,
      factor: 1,
      next: old?.next ?? 0,
    })
    return true
  }
  pace(key: string, readActiveDemand: () => number, now: number) {
    const b = this.buckets.get(key)
    const until = this.pauses.get(key)?.until ?? 0
    if (until > now) {
      const resume = b && !this.available(b) ? Math.max(until, b.reset) : until
      return { factor: 1, wait: Math.ceil((resume - now) / 1000) }
    }
    if (!b || b.reset <= now) return { factor: 1, wait: 0 }
    const slots = this.available(b)
    if (!slots) return { factor: 1, wait: Math.ceil((b.reset - now) / 1000) }
    const demand = readActiveDemand()
    // Hold the multiplier between observations. Recalculating every tick would
    // shorten each interval as the reset approaches, even with no new capacity.
    if (b.demand !== demand) {
      b.demand = demand
      b.factor = Math.max(1, (((b.reset - now) / 1000) * demand) / slots)
    }
    return { factor: b.factor, wait: 0 }
  }
  take(key: string, sender: number, now: number) {
    if (this.reservePercent === 100 || (this.pauses.get(key)?.until ?? 0) > now) return false
    const b = this.buckets.get(key)
    if (!b) return true
    for (const [id, expires] of b.pending) if (expires <= now) b.pending.delete(id)
    const reserved = b.pending.size + b.inFlight.size
    const restarting = b.reset <= now
    if (now < b.next || (restarting && reserved > 0)) {
      b.deferred.add(sender)
      return false
    }
    if (!restarting && (reserved >= this.available(b) || b.pending.has(sender))) return false
    if (b.deferred.delete(sender) || restarting) b.next = now + 1000
    // An input gesture sometimes produces no network request at all.
    b.pending.set(sender, now + 4000)
    return true
  }
  forget(profile: string) {
    for (const key of this.pauses.keys()) if (key.startsWith(profile + '/')) this.pauses.delete(key)
    for (const key of this.buckets.keys()) if (key.startsWith(profile + '/')) this.buckets.delete(key)
  }
}

// Each column has a single clock. The main process shares the account budget.
export type RefreshTimer = {
  base: number
  interval: number
  remaining: number
  paused: boolean
  wait: number
  refreshing: boolean
}
export class RefreshClock {
  private base = 0
  private elapsed = 0
  private last = 0
  private step = 0
  private reading?: RefreshTimer
  private deadline = 0
  active = false
  get refreshing() {
    return !!this.reading?.refreshing
  }
  get demand() {
    return this.active ? 1 / this.base : 0
  }
  start(seconds: number, active: boolean, now: number) {
    if (this.refreshing) return
    this.step = this.last ? Math.max(0, Math.min(5, (now - this.last) / 1000)) : 1
    this.last = now
    if (this.base !== seconds) this.elapsed = 0
    this.base = seconds
    this.active = active && seconds > 0
  }
  pause() {
    this.active = false
  }
  // Unlike a temporarily covered window, a closed deck runs down to zero.
  // Keep the current paced deadline even when this column leaves the budget.
  park(seconds: number, now: number) {
    this.pause()
    if (!seconds || this.refreshing) return 0
    if (!this.reading || this.base !== seconds) {
      // The first renderer tick may not have arrived yet.
      this.start(seconds, false, now)
      this.step = 0
      this.update(1, 0, false, () => false)
    }
    return this.deadline
  }
  resume(now: number) {
    const timer = this.reading
    if (!timer || now >= this.deadline) return
    const left = Math.ceil((this.deadline - now) / 1000)
    if (!timer.wait) this.elapsed += Math.max(0, (now - this.last) / 1000)
    this.last = now
    return { ...timer, ...(timer.wait ? { wait: left } : { remaining: left }), paused: true }
  }
  // The interval starts at the visible handoff. Exclude the download,
  // layout and any time spent waiting to uncover the new page.
  complete(now: number) {
    const current = this.reading
    if (!current?.refreshing) return
    this.elapsed = 0
    this.last = now
    this.deadline = now + current.interval * 1000
    this.reading = { ...current, remaining: current.interval, refreshing: false, paused: !this.active }
    return this.reading
  }
  update(factor: number, wait: number, notice: boolean, permit: () => boolean) {
    if (this.reading?.refreshing) return { timer: this.reading, run: false }
    const base = this.base
    const interval = base * factor
    // A pause still counts toward the effective interval. Preserve the last
    // five seconds, or less if the pause began closer to the deadline.
    this.elapsed +=
      this.active && !wait ? this.step : Math.max(0, Math.min(this.step, interval - 5 - this.elapsed))
    this.step = 0
    const due = this.elapsed >= interval || (notice && factor === 1)
    const run = this.active && !wait && due && permit()
    const timer: RefreshTimer = {
      base,
      interval: Math.ceil(interval),
      remaining: due ? 0 : Math.max(0, Math.ceil(interval - this.elapsed)),
      refreshing: run,
      paused: !this.active || !!wait || (due && !run),
      wait,
    }
    this.reading = timer
    this.deadline = this.last + (wait || (due ? 0 : interval - this.elapsed)) * 1000
    return { timer, run }
  }
}
