import { setTimeout as wait } from 'node:timers/promises'

// A minimal DevTools client. Electron and WebView2 expose the same endpoint,
// so both apps receive identical input and are read in the same way.
export async function targets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`)
  return response.json()
}

export async function connect(url) {
  const socket = new WebSocket(url)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = () => reject(Error('DevTools connection failed'))
  })
  let last = 0
  const pending = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    const call = pending.get(message.id)
    if (!call) return
    pending.delete(message.id)
    if (message.error) call.reject(Error(message.error.message))
    else call.resolve(message.result)
  }
  socket.onclose = () => {
    for (const { reject } of pending.values()) reject(Error('DevTools connection closed'))
    pending.clear()
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++last, { resolve, reject })
      socket.send(JSON.stringify({ id: last, method, params }))
    })
  return {
    send,
    async evaluate(expression) {
      const { result, exceptionDetails } = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      })
      if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    },
    close: () => socket.close(),
  }
}

export async function until(check, message, ms = 30000, interval = 100) {
  const end = performance.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (performance.now() >= end) throw Error(`${message} (waited ${ms} ms)`)
    await wait(interval)
  }
}
