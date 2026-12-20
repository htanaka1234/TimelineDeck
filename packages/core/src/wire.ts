// One port per trusted document. The native adapter checks frame and origin
// before delivery and disposes the port when that document is replaced.
export interface TextPort {
  send(text: string): void
  subscribe(receive: (text: string) => void): () => void
}

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

type Pending = {
  finish(value: unknown): void
  fail(error: Error): void
}
export type Wire = ReturnType<typeof openWire>

export function openWire(port: TextPort, timeoutMs = 15000, maxChars = 4 * 1024 * 1024) {
  const pending = new Map<string, Pending>()
  const events = new Map<string, Set<(value: unknown) => void>>()
  const session = crypto.randomUUID()
  let sequence = 0
  let closed = false
  function send(message: object) {
    if (closed) throw Error('Wire closed')
    const text = JSON.stringify({ v: 1, ...message })
    if (text.length > maxChars) throw Error('Message too large')
    port.send(text)
  }
  const unsubscribe = port.subscribe((text) => {
    if (closed || typeof text !== 'string' || text.length > maxChars) return
    let msg: unknown
    try {
      msg = JSON.parse(text)
    } catch {
      return
    }
    if (!record(msg) || msg.v !== 1) return
    if (msg.kind === 'event' && typeof msg.name === 'string' && 'payload' in msg) {
      events.get(msg.name)?.forEach((receive) => receive(msg.payload))
    }
    if (msg.kind !== 'response' || typeof msg.id !== 'string') return
    const call = pending.get(msg.id)
    if (!call) return
    if ('result' in msg && !('error' in msg)) call.finish(msg.result)
    else call.fail(Error(typeof msg.error === 'string' ? msg.error : 'Invalid response'))
  })
  return {
    request(method: string, params: object = {}, timeout = timeoutMs) {
      return new Promise<unknown>((resolve, reject) => {
        const id = session + '/' + ++sequence
        const timer = setTimeout(() => fail(Error('Timeout: ' + method)), timeout)
        function clear() {
          clearTimeout(timer)
          pending.delete(id)
        }
        function fail(error: unknown) {
          clear()
          reject(error)
        }
        pending.set(id, {
          finish(value) {
            clear()
            resolve(value)
          },
          fail,
        })
        try {
          send({ kind: 'request', id, method, params })
        } catch (error) {
          fail(error)
        }
      })
    },
    emit(name: string, payload: object) {
      send({ kind: 'event', name, payload })
    },
    on(name: string, receive: (value: unknown) => void) {
      if (closed) throw Error('Wire closed')
      const listeners = events.get(name) ?? new Set()
      events.set(name, listeners)
      listeners.add(receive)
      return () => {
        listeners.delete(receive)
      }
    },
    close() {
      if (closed) return
      closed = true
      unsubscribe()
      events.clear()
      pending.forEach((call) => call.fail(Error('Wire closed')))
    },
  }
}
