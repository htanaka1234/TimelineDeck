const maxConcurrentLoads = 4

export class TimelineLoads<T> {
  private waiting = new Map<T, () => Promise<void>>()
  private running = 0

  constructor(private order: () => Iterable<T>) {}

  enqueue(item: T, start: () => Promise<void>) {
    this.waiting.set(item, start)
    this.pump()
  }

  isWaiting(item: T) {
    return this.waiting.has(item)
  }

  cancel(item: T) {
    this.waiting.delete(item)
  }

  pump() {
    if (!this.waiting.size || this.running >= maxConcurrentLoads) return
    for (const item of this.order()) {
      const start = this.waiting.get(item)
      if (!start) continue
      this.waiting.delete(item)
      this.running++
      void start().finally(() => {
        this.running--
        this.pump()
      })
      if (this.running >= maxConcurrentLoads || !this.waiting.size) break
    }
  }
}
