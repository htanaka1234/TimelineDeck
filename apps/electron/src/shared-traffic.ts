import type { OnBeforeRequestListenerDetails as Request, CallbackResponse } from 'electron'

// A session has exactly one webRequest listener. The same queue also covers
// individual pages during fallback, until the user disables sharing.
export class SerialReads {
  private active?: number
  private detach?: () => void
  private waiting: { id: number; start: () => void }[] = []
  private after = new Map<number, ((response: CallbackResponse) => void)[]>()

  enqueue(request: Request, prepare: () => Promise<boolean>, respond: (result: CallbackResponse) => void) {
    const id = request.id
    const owner = request.webContentsId
    this.waiting.push({
      id,
      start: () => {
        const wc = request.webContents
        if (wc?.isDestroyed()) {
          respond({ cancel: true })
          this.finish(id)
          return
        }
        const end = () => this.finish(id)
        wc?.once('destroyed', end)
        wc?.once('render-process-gone', end)
        this.detach = () => {
          wc?.off('destroyed', end)
          wc?.off('render-process-gone', end)
        }
        const next: ((response: CallbackResponse) => void)[] = []
        if (owner !== undefined) this.after.set(owner, next)
        void prepare()
          .catch(() => false)
          .then((ok) => {
            if (this.active !== id) ok = false
            if (owner !== undefined && this.after.get(owner) === next) this.after.delete(owner)
            respond({ cancel: !ok })
            for (const send of next) send({ cancel: !ok })
            if (!ok) this.finish(id)
          })
      },
    })
    this.pump()
  }

  follow(request: Request, respond: (result: CallbackResponse) => void) {
    const list = this.after.get(request.webContentsId ?? -1)
    if (!list || !/\/(ListByRestId|ViewerBadgeCounts)$/.test(new URL(request.url).pathname)) return false
    list.push(respond)
    return true
  }

  finish(id: number) {
    if (this.active !== id) {
      // A page can abort a request before its turn. Nothing reports its end again.
      this.waiting = this.waiting.filter((request) => request.id !== id)
      return
    }
    this.detach?.()
    this.detach = undefined
    this.active = undefined
    this.pump()
  }

  private pump() {
    if (this.active !== undefined) return
    const next = this.waiting.shift()
    if (!next) return
    this.active = next.id
    next.start()
  }
}
