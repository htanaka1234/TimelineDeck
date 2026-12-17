// A restartable one-shot timer that works the same in Node and in a web page.
// Node's Timeout.refresh() is not available in browsers or WebView hosts.
export class Timer {
  private handle?: ReturnType<typeof setTimeout>
  private run?: () => void
  private ms = 0

  set(ms: number, run: () => void) {
    this.clear()
    this.ms = ms
    this.run = run
    this.handle = setTimeout(() => {
      this.handle = undefined
      run()
    }, ms)
  }
  clear() {
    clearTimeout(this.handle)
    this.handle = undefined
    this.run = undefined
  }
  // Restart the last timer from now, even if it has already fired.
  extend() {
    const run = this.run
    if (run) this.set(this.ms, run)
  }
  get pending() {
    return this.handle !== undefined
  }
}
