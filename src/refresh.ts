// Only keep numeric limits, keyed by account and operation. No requests or cookies are stored.
type Headers = Record<string, string[]>
type Limit = { limit: number; remaining: number; reset: number }
type Budget = Limit & {
  pending: Map<number, number>
  inFlight: Set<number>
  deferred: Set<number>
  demand: number
  factor: number
  next: number
}

export function timelineOperation(path: string) {
  return (
    path.match(
      /\/graphql\/[^/]+\/(\w*Timeline|UserTweets\w*|UserMedia|Bookmarks|Likes|Notifications\w*)\/?$/i,
    )?.[1] ?? (path.endsWith('/home_timeline.json') ? 'HomeTimeline' : undefined)
  )
}
export function defaultOperation(url: string) {
  const path = new URL(url).pathname
  if (path === '/home') return 'HomeTimeline'
  if (path === '/search') return 'SearchTimeline'
  if (/^\/i\/lists\/\d+\/?$/.test(path)) return 'ListLatestTweetsTimeline'
}

function readLimit(headers: Headers, status: number, now: number): Limit | undefined {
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

// One request is left for manual use unless the entire allowance is one request.
const available = (b: Limit) => Math.max(0, b.remaining - (b.limit > 1 ? 1 : 0))
export class RateLimits {
  private buckets = new Map<string, Budget>()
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
  exhausted(key: string, now: number) {
    const b = this.buckets.get(key)
    return !!b && b.reset > now && !available(b)
  }
  observe(key: string, sender: number | undefined, headers: Headers, status: number, now: number) {
    const old = this.buckets.get(key)
    const sample = readLimit(headers, status, now)
    if (!sample || (old && sample.reset < old.reset)) return
    const pending = old?.pending ?? new Map<number, number>()
    if (sender !== undefined) pending.delete(sender)
    // Responses can arrive in reverse order. Only a new window can replenish the allowance.
    if (old && old.reset === sample.reset) sample.remaining = Math.min(old.remaining, sample.remaining)
    this.buckets.set(key, {
      ...sample,
      pending,
      inFlight: old?.inFlight ?? new Set(),
      deferred: old?.deferred ?? new Set(),
      demand: 0,
      factor: 1,
      next: old?.next ?? 0,
    })
  }
  pace(key: string, demand: number, now: number) {
    const b = this.buckets.get(key)
    if (!b || b.reset <= now) return { factor: 1, wait: 0 }
    const slots = available(b)
    if (!slots) return { factor: 1, wait: Math.ceil((b.reset - now) / 1000) }
    // Hold the multiplier between observations. Recalculating every tick would
    // shorten each interval as the reset approaches, even with no new capacity.
    if (b.demand !== demand) {
      b.demand = demand
      b.factor = Math.max(1, (((b.reset - now) / 1000) * demand) / slots)
    }
    return { factor: b.factor, wait: 0 }
  }
  take(key: string, sender: number, now: number) {
    const b = this.buckets.get(key)
    if (!b) return true
    for (const [id, expires] of b.pending) if (expires <= now) b.pending.delete(id)
    const reserved = b.pending.size + b.inFlight.size
    const restarting = b.reset <= now
    if (now < b.next || (restarting && reserved > 0)) {
      b.deferred.add(sender)
      return false
    }
    if (!restarting && (reserved >= available(b) || b.pending.has(sender))) return false
    if (b.deferred.delete(sender) || restarting) b.next = now + 1000
    // An input gesture sometimes produces no network request at all.
    b.pending.set(sender, now + 4000)
    return true
  }
  forget(profile: string) {
    for (const key of this.buckets.keys()) if (key.startsWith(profile + '/')) this.buckets.delete(key)
  }
}

// The renderer reports whether the user is reading. The main process owns both
// clocks so simultaneous columns must draw from the same account budget.
export type RefreshTimer = { base: number; interval: number; remaining: number; paused: boolean; wait: number }
export class RefreshClock {
  private home = 0
  private periodic = 0
  private homeElapsed = 0
  private periodicElapsed = 0
  private last = 0
  active = false
  get demand() {
    return this.active ? (this.home ? 1 / this.home : 0) + (this.periodic ? 1 / this.periodic : 0) : 0
  }
  start(home: number, periodic: number, active: boolean, now: number) {
    const step = this.last ? Math.max(0, Math.min(5, (now - this.last) / 1000)) : 1
    this.last = now
    if (this.home !== home) this.homeElapsed = 0
    if (this.periodic !== periodic) this.periodicElapsed = 0
    this.home = home
    this.periodic = periodic
    this.active = active
    this.homeElapsed += step
    if (active) this.periodicElapsed += step
  }
  pause() {
    this.active = false
    this.last = 0
  }
  update(factor: number, wait: number, notice: boolean, permit: () => boolean) {
    const homeDue = this.home > 0 && this.homeElapsed >= this.home * factor
    const periodicDue = this.periodic > 0 && this.periodicElapsed >= this.periodic * factor
    const due = homeDue || periodicDue
    const run = this.active && !wait && (due || (notice && factor === 1)) && permit()
    if (run) {
      if (homeDue) this.homeElapsed = 0
      if (periodicDue) this.periodicElapsed = 0
    }
    const base = this.periodic || this.home
    const elapsed = this.periodic ? this.periodicElapsed : this.homeElapsed
    const timer: RefreshTimer = {
      base,
      interval: Math.ceil(base * factor),
      remaining: Math.max(0, Math.ceil(base * factor - elapsed)),
      paused: !this.active || !!wait || (due && !run),
      wait,
    }
    return { timer, run }
  }
}
