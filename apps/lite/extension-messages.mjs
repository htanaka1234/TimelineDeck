// Deliver a message to chrome.runtime.onMessage listeners using Chrome's response rules.
export function dispatch(listeners, message, sender) {
  if (!listeners.size)
    return Promise.reject(Error('Could not establish connection. Receiving end does not exist.'))
  return new Promise((resolve, reject) => {
    let pending = false
    for (const listener of listeners) {
      const result = listener(message, sender, resolve)
      if (result === true) pending = true
      else if (typeof result?.then === 'function') {
        pending = true
        result.then(resolve, reject)
      }
    }
    if (!pending) resolve(undefined)
  })
}

export function finish(result, callback) {
  if (typeof callback !== 'function') return result
  result.then(callback, (error) => {
    console.error(error)
    callback()
  })
}
