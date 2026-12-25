import type { WebContents } from 'electron'

type State = 'active' | 'frozen'

export class TileLifecycle {
  private state: { phase: State } | { phase: 'waiting'; timer: NodeJS.Timeout } = { phase: 'active' }
  private applied: State | undefined = 'active'
  private pending = false
  private retry?: NodeJS.Timeout
  private wc: WebContents
  private resumed?: () => void

  constructor(wc: WebContents, resumed?: () => void) {
    this.wc = wc
    this.resumed = resumed
    wc.once('destroyed', () => {
      if (this.state.phase === 'waiting') clearTimeout(this.state.timer)
      clearTimeout(this.retry)
    })
  }

  setHidden(hidden: boolean) {
    if (this.wc.isDestroyed()) return
    if (hidden) {
      if (this.state.phase !== 'active') return
      this.state = {
        phase: 'waiting',
        timer: setTimeout(() => {
          this.state = { phase: 'frozen' }
          void this.apply()
        }, 3000),
      }
    } else if (this.state.phase !== 'active') {
      if (this.state.phase === 'waiting') clearTimeout(this.state.timer)
      this.state = { phase: 'active' }
      void this.apply()
    }
  }

  private get target(): State {
    return this.state.phase === 'frozen' ? 'frozen' : 'active'
  }

  private async apply() {
    const wc = this.wc
    if (this.pending || wc.isDestroyed()) return
    const state = this.target
    if (state === this.applied) return
    clearTimeout(this.retry)
    this.pending = true
    let attached = false
    try {
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach()
        attached = true
      }
      try {
        await wc.debugger.sendCommand('Page.setWebLifecycleState', { state })
      } finally {
        if (attached && !wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach()
      }
      this.applied = state
    } catch {
      // A disconnect can race the acknowledgement. Reassert the latest state.
      this.applied = undefined
    } finally {
      this.pending = false
    }
    if (wc.isDestroyed()) return
    if (this.target !== state) void this.apply()
    else if (this.applied === 'active') this.resumed?.()
    else if (!this.applied) this.retry = setTimeout(() => void this.apply(), 1000)
  }
}
