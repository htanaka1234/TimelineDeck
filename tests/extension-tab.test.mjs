import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as turn } from 'node:timers/promises'
import vm from 'node:vm'
import { build } from 'esbuild'

const { outputFiles } = await build({
  entryPoints: ['apps/lite/extension-tab.mjs'],
  bundle: true,
  write: false,
})
const script = new vm.Script(outputFiles[0].text)
const origin = 'chrome-extension://' + 'a'.repeat(32)

function load(popup, saved, failure = 'Cannot access contents of the page.') {
  const open = [1, 2]
  const requests = []
  let receive, click
  const links = []
  const world = {
    document: {
      createElement: () => ({
        click() {
          links.push(this)
        },
      }),
    },
    XMLHttpRequest: class {
      open(_, url) {
        this.url = url
      }
      send() {
        this.response = new Blob([this.url])
        this.onload()
      }
    },
    URL,
    console,
    setTimeout: (fn, delay) => setTimeout(fn, delay).unref(),
    location: new URL(origin + '/popup.html'),
    fetch: async (url) => ({ text: async () => 'code from ' + url }),
    addEventListener: (_, fn) => (click = fn),
    caches: { open: async () => ({ match: async () => saved && { json: async () => saved } }) },
    timelineDeckPopup: popup,
    chrome: {
      tabs: {
        query: async () => open.map((id) => ({ id, windowId: id * 10, active: true })),
        get: async (id) => {
          if (!open.includes(id)) throw Error('No tab')
          return { id }
        },
        create: async () => 'native tab',
        async sendMessage() {
          throw Error('Could not establish connection. Receiving end does not exist.')
        },
        captureVisibleTab: async () => 'native capture',
      },
      windows: { WINDOW_ID_CURRENT: -2, get: async (id) => ({ id, type: 'normal' }) },
      scripting: {
        async executeScript() {
          throw Error(failure)
        },
      },
      runtime: {
        id: 'a'.repeat(32),
        onMessage: { addListener() {}, removeListener() {} },
        getManifest: () => ({ optional_permissions: ['downloads'] }),
        getURL: (file) => origin + '/' + file,
        sendMessage: async () => 'sent',
      },
      permissions: { contains: async () => false, request: () => new Promise(() => {}) },
      webview: {
        addEventListener: (_, fn) => (receive = fn),
        async postMessage(request) {
          requests.push(request)
          await turn()
          receive({ data: { id: request.id, result: 'host ' + request.method } })
        },
      },
    },
  }
  script.runInContext(vm.createContext(world))
  return {
    ...world.chrome,
    world,
    links,
    receive: (data) => receive({ data }),
    open,
    requests,
    click: (isTrusted) => click({ isTrusted }),
  }
}

const target = { id: 2, windowId: 20, page: { url: 'https://example.com/' }, capture: true, script: true }
const active = { active: true, currentWindow: true }

test('popup and worker resolve the selected tile', async () => {
  const popup = load(target)
  const [tab, ...others] = await popup.tabs.query(active)
  assert.deepEqual([tab.id, tab.url, others.length], [2, 'https://example.com/', 0])
  assert.equal((await popup.windows.getCurrent()).id, 20)
  assert.equal(popup.world.timelineDeckPopup, undefined)

  const worker = load(undefined, { id: 2, windowId: 20 })
  const [selected] = await worker.tabs.query({ active: true, lastFocusedWindow: true })
  assert.deepEqual([selected.id, selected.url], [2, undefined])
  worker.open.pop()
  assert.deepEqual(
    (await worker.tabs.query(active)).map((t) => t.id),
    [1],
  )
})

test('capture is limited to the selected tile and granted permissions', async () => {
  const { tabs, requests } = load(target)
  assert.equal(await tabs.captureVisibleTab(20, { format: 'png' }), 'host capture')
  assert.equal(await new Promise((resolve) => tabs.captureVisibleTab(null, {}, resolve)), 'host capture')
  await assert.rejects(tabs.captureVisibleTab(10), /No active tile/)
  assert.deepEqual(
    requests.map((r) => r.format),
    ['png', undefined],
  )
  assert.equal(await load({ ...target, capture: false }).tabs.captureVisibleTab(), 'native capture')
})

test('scripts fall back to the host only for the selected tile', async () => {
  const details = { target: { tabId: 2 }, func: (a) => a, args: ['x'] }
  const { scripting, requests } = load(target)
  assert.equal((await scripting.executeScript(details))[0].result, 'host script')
  assert.equal(requests[0].code[0], '((a) => a)(...["x"])')
  await scripting.executeScript({ target: { tabId: 2 }, files: ['a.js'], world: 'MAIN' })
  assert.deepEqual([requests[1].code[0], requests[1].main], [`code from ${origin}/a.js`, true])
  await assert.rejects(scripting.executeScript({ ...details, target: { tabId: 1 } }), /Cannot access/)
  await assert.rejects(
    scripting.executeScript({ ...details, target: { tabId: 2, frameIds: [5] } }),
    /Cannot access/,
  )
  await assert.rejects(load(target, undefined, 'Syntax').scripting.executeScript(details), /Syntax/)
  await assert.rejects(load({ ...target, script: false }).scripting.executeScript(details), /Cannot access/)
})

test('extension pages open in the host and image downloads need a real click', async () => {
  const { tabs, runtime, requests, click } = load({ ...target, downloader: true })
  await tabs.create({ url: 'capture.html?id=1' })
  assert.deepEqual([requests[0].method, requests[0].url], ['open', origin + '/capture.html?id=1'])
  assert.equal(await tabs.create({ url: 'https://example.com/' }), 'native tab')
  const message = { type: 'downloadImages', imagesToDownload: ['https://example.com/a.png'] }
  click(false)
  await runtime.sendMessage(message)
  assert.equal(requests.length, 1)
  click(true)
  await runtime.sendMessage(message)
  assert.deepEqual([requests[1].method, requests[1].urls], ['save', message.imagesToDownload])
  assert.equal(await runtime.sendMessage({ type: 'other' }), 'sent')
})

test('messages reach the page through the host and its messages reach the popup', async () => {
  const { tabs, runtime, requests, receive } = load(target)
  assert.equal(await tabs.sendMessage(2, 'hello', { frameId: 0 }), 'host send')
  await assert.rejects(tabs.sendMessage(1, 'hello'), /Receiving end/)
  receive({ call: 7, message: 'to worker' })
  await turn()
  assert.deepEqual([requests[1].method, requests[1].call, requests[1].result], ['reply', 7, 'sent'])
  runtime.onMessage.addListener((message, sender, reply) => {
    setTimeout(() => reply([message, sender.tab.id]))
    return true
  })
  receive({ call: 8, message: 'to popup' })
  while (requests.length < 3) await turn()
  assert.deepEqual([requests[2].call, ...requests[2].result], [8, 'to popup', 2])
})

test('optional downloads save only files created by the extension', async () => {
  const { permissions, downloads, links, world } = load(target)
  // Node reports an opaque origin for extension URLs.
  const file = `filesystem:${world.location.origin}/temporary/a%20b.png`
  assert.equal(await permissions.request({ permissions: ['downloads'] }), true)
  assert.equal(await permissions.request({ permissions: ['downloads', 'tabs'] }), false)
  assert.equal(await permissions.request({ origins: ['https://example.com/*'] }), false)
  await downloads.download({ url: file, filename: 'shots/a b.png' })
  assert.equal(links[0].download, 'a b.png')
  assert.match(links[0].href, /^blob:/)
  await assert.rejects(downloads.download({ url: 'https://example.com/a.exe' }), /Only files/)
  assert.equal(links.length, 1)
})
