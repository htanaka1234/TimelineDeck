const maxConcurrentLoads = 4

export class TimelineLoads<T> {
  private waiting = new Map<T, { start: () => Promise<void>; retry: boolean }>()
  private running = new Set<T>()

  constructor(private order: () => Iterable<T>) {}

  enqueue(item: T, start: () => Promise<void>) {
    this.waiting.set(item, { start, retry: this.running.has(item) })
    this.pump()
  }

  isWaiting(item: T) {
    return this.waiting.has(item)
  }

  cancel(item: T) {
    this.waiting.delete(item)
  }

  pump() {
    if (!this.waiting.size || this.running.size >= maxConcurrentLoads) return
    // Give waiting tiles their first turn before restarting a stopped navigation.
    for (const retry of [false, true]) {
      for (const item of this.order()) {
        const load = this.waiting.get(item)
        if (!load || load.retry !== retry || this.running.has(item)) continue
        this.waiting.delete(item)
        this.running.add(item)
        void load.start().finally(() => {
          this.running.delete(item)
          this.pump()
        })
        if (this.running.size >= maxConcurrentLoads || !this.waiting.size) return
      }
    }
  }
}
