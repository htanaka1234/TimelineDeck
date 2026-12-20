import { readLimit, type PageReading } from '@timelinedeck/core/refresh'
import { timelineRequest } from '@timelinedeck/core/traffic'

// Install only in the page world when native response monitoring is unavailable.
// The callback carries numeric readings, never a privileged host object.
export function observeTimeline(report: (reading: PageReading) => void) {
  const originalFetch = window.fetch
  const originalOpen = XMLHttpRequest.prototype.open
  let active = true
  function response(url: string, method: string, status: number, header: (name: string) => string | null) {
    if (!active || (status !== 429 && (status < 200 || status >= 300))) return
    const operation = timelineRequest(url, method)?.operation
    if (!operation) return
    const headers: Record<string, string[]> = {}
    for (const key of ['limit', 'remaining', 'reset']) {
      const name = 'x-rate-limit-' + key
      const raw = header(name)
      if (raw) headers[name] = [raw]
    }
    const sample = readLimit(headers, status, Date.now())
    const reset = Number(headers['x-rate-limit-reset']?.[0]) * 1000
    report({ operation, status, ...(sample ?? (status === 429 && Number.isSafeInteger(reset) ? { reset } : {})) })
  }
  const observeFetch: typeof fetch = function (input, init) {
    const result = originalFetch.call(window, input, init)
    result
      .then((res) => {
        if (!res.redirected)
          response(
            res.url,
            (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase(),
            res.status,
            (name) => res.headers.get(name),
          )
      })
      .catch(() => {})
    return result
  }
  const listeners = new WeakMap<XMLHttpRequest, () => void>()
  const observeOpen: typeof originalOpen = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...args: unknown[]
  ) {
    Reflect.apply(originalOpen, this, [method, url, ...args])
    const previous = listeners.get(this)
    if (previous) this.removeEventListener('load', previous)
    const listener = () =>
      response(this.responseURL, method.toUpperCase(), this.status, (name) => this.getResponseHeader(name))
    listeners.set(this, listener)
    this.addEventListener('load', listener, { once: true })
  }
  window.fetch = observeFetch
  XMLHttpRequest.prototype.open = observeOpen
  return () => {
    active = false
    if (window.fetch === observeFetch) window.fetch = originalFetch
    if (XMLHttpRequest.prototype.open === observeOpen) XMLHttpRequest.prototype.open = originalOpen
  }
}
