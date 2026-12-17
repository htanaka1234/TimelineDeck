import { Timer } from './timer.ts'

// Automatic refresh of one X timeline tile, independent of the host's web
// view. The host implements TilePort with its own view, input and capture
// APIs; the order of steps, timeouts and recovery stay the same everywhere.

export type RefreshMethod = 'capture' | 'home' | 'notice' | 'tab'
export type RefreshCover = 'dom' | 'image'
export type RefreshPhase = 'capture' | 'check' | 'click' | 'down' | 'up' | 'waiting' | 'settle' | 'cancel'

// Commands the host sends to the guest script in the tile.
export type RefreshCommand =
  | 'dom-wheel-check'
  | 'dom-refresh-check'
  | 'wheel-check'
  | 'refresh-check'
  | `activate-${Exclude<RefreshMethod, 'capture'>}`
  | 'refresh-cancel'
  | 'refresh-quiet'
  | 'refresh-settle'
  | 'refresh-uncover'

export interface TileQuirks {
  // The view can be exposed while the engine still throttles it in the
  // background (macOS). Lift throttling before the pre-refresh paint.
  unthrottleBeforeCheck: boolean
  // The guest may switch from a DOM cover to an image cover just as it is
  // occluded (macOS). Always clear its refresh origin when uncovering.
  alwaysUncoverGuest: boolean
}

export interface TilePort {
  readonly quirks: TileQuirks
  // Every host condition for an automatic action: visible, loaded, at the
  // column's base URL, not rate limited and still the tile's current page.
  canRefresh(): boolean
  // The page still exists and can receive commands.
  alive(): boolean
  operation(): string | undefined
  send(command: RefreshCommand): void
  // A trusted wheel event at the centre of the view.
  wheel(deltaY: number): void
  viewHeight(): number
  // A still image of the page as a data URL, or null for an empty frame.
  capture(): Promise<string | null>
  showStill(image: string): void
  setThrottling(enabled: boolean): void
  position(): void
  // Replace the page with a fresh load when the timeline stopped updating.
  recover(): void
  // No refresh was started; let the tile's clock continue.
  skipped(): void
  // The cover was removed after a refresh ended in any way.
  uncovered(): void
}

type Run = { method: RefreshMethod; cover: RefreshCover; phase: RefreshPhase; request?: number }

// Search and Latest lists can stop delivering new posts to a page that stays open.
export const monitoredOperation = (operation?: string) =>
  operation === 'SearchTimeline' || operation === 'ListLatestTweetsTimeline'

export class TileRefresh {
  private run?: Run
  private readonly timer = new Timer()
  private readonly port: TilePort
  missedUpdates = 0

  constructor(port: TilePort) {
    this.port = port
  }

  get active() {
    return !!this.run
  }
  get phase() {
    return this.run?.phase
  }
  get cover() {
    return this.run?.cover
  }
  // Keep the view's viewport while the shell shows the captured frame.
  get showsStill() {
    return this.run?.cover === 'image' && !['capture', 'check'].includes(this.run.phase)
  }

  // Start every automatic action, including Home and the new-post banner,
  // only after the renderer has painted the previous frame.
  start(method: RefreshMethod | 'short', cover: RefreshCover) {
    const { port } = this
    if (this.run || !port.canRefresh()) return port.skipped()
    const monitored = monitoredOperation(port.operation())
    if (monitored && (method === 'capture' || method === 'short') && this.missedUpdates >= 2) {
      this.missedUpdates = 0
      return port.recover()
    }
    if (method === 'short') {
      if (monitored) this.missedUpdates++
      return port.skipped()
    }
    this.run = { method, cover, phase: 'check' }
    this.timer.set(5000, () => this.stop())
    if (port.quirks.unthrottleBeforeCheck) port.setThrottling(false)
    if (cover === 'image') void this.captureImage()
    else port.send(method === 'capture' ? 'dom-wheel-check' : 'dom-refresh-check')
  }
  // The guest asks for an image cover instead of its DOM cover.
  requestImage() {
    if (this.run?.cover === 'dom' && this.run.phase === 'check') void this.captureImage()
  }
  // The shell has painted the still image.
  stillReady() {
    const run = this.run
    if (run?.phase !== 'capture' || !this.port.canRefresh()) return
    run.phase = 'check'
    this.port.send(run.method === 'capture' ? 'wheel-check' : 'refresh-check')
  }
  // The guest is ready for the action.
  begin() {
    const run = this.run
    const { port } = this
    if (!run || run.phase !== 'check') return
    if (!port.canRefresh()) return this.stop()
    this.timer.clear()
    run.phase = 'click'
    port.setThrottling(false)
    port.position()
    if (run.method === 'capture') return this.turnWheel('down')
    if (run.method === 'tab') this.missedUpdates++
    // Re-selecting Home sometimes changes history without starting a request.
    // In that case reuse the current cover for the wheel gesture.
    this.timer.set(run.method === 'home' ? 1200 : 650, () => {
      if (run.method === 'home') this.turnWheel('down')
      else this.stop(false)
    })
    port.send(`activate-${run.method}`)
  }
  // The guest is still filtering rows after the refresh.
  filtering() {
    if (this.run?.phase === 'settle') this.timer.extend()
  }
  // A timeline request from this exact tile started.
  requestStarted(request: number) {
    this.missedUpdates = 0
    const run = this.run
    // Wait for the actual response, which can outlast the wheel gesture.
    // Bound the wait so an interrupted connection cannot trap the cover.
    if (run && (run.phase === 'click' || run.phase === 'up')) {
      run.phase = 'waiting'
      run.request = request
      this.timer.set(18000, () => this.stop(false))
    }
  }
  requestCompleted(request: number) {
    if (this.run?.phase === 'waiting' && this.run.request === request) this.stop(false)
  }
  stop(interrupted = true) {
    const run = this.run
    if (!run || run.phase === 'cancel' || (!interrupted && run.phase === 'settle')) return
    if (run.phase === 'capture' || !this.port.alive()) return this.uncover()
    if (interrupted && run.phase === 'down' && this.missedUpdates) this.missedUpdates--
    const quiet = run.phase === 'up' && !run.request
    run.phase = interrupted ? 'cancel' : 'settle'
    this.port.send(interrupted ? 'refresh-cancel' : quiet ? 'refresh-quiet' : 'refresh-settle')
    this.timer.set(interrupted ? 1200 : 4000, () => this.uncover())
  }
  uncover() {
    const run = this.run
    const { port } = this
    if (!run) return port.skipped()
    if ((run.cover === 'dom' || port.quirks.alwaysUncoverGuest) && port.alive()) port.send('refresh-uncover')
    this.timer.clear()
    this.run = undefined
    port.uncovered()
  }
  // Stop and remove the cover at once, for example before moving the tile.
  abort() {
    this.stop()
    if (this.run) this.uncover()
  }
  // Drop the state without talking to the page, which is going away.
  dispose() {
    this.timer.clear()
    this.run = undefined
  }

  private async captureImage() {
    const run = this.run
    if (!run) return
    run.cover = 'image'
    run.phase = 'capture'
    try {
      const image = await this.port.capture()
      if (this.run !== run) return
      if (!image || !this.port.canRefresh()) return this.uncover()
      this.port.showStill(image)
    } catch {
      if (this.run === run) this.uncover()
    }
  }
  private turnWheel(direction: 'down' | 'up') {
    const run = this.run
    const { port } = this
    const down = direction === 'down'
    if (!run || run.phase !== (down ? 'click' : 'down')) return
    if (!port.canRefresh()) return this.stop()
    run.phase = direction
    const distance = Math.max(980, port.viewHeight() + 80)
    if (down && monitoredOperation(port.operation())) this.missedUpdates++
    this.timer.set(
      // The view can dispatch the final scroll event a frame or more than a
      // second after the input. A request ends this wait early.
      down ? 1800 : 2400,
      () => (down ? this.turnWheel('up') : this.stop(false)),
    )
    port.wheel(down ? -distance : distance + 170)
  }
}
