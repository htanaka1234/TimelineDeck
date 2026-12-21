export const port = {
  send: (text) => chrome.webview.postMessage(text),
  subscribe(receive) {
    const listener = (e) => receive(e.data)
    chrome.webview.addEventListener('message', listener)
    return () => chrome.webview.removeEventListener('message', listener)
  },
}
