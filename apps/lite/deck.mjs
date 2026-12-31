import { flushSync } from 'react-dom'
import { filtersBy, showsRegions } from '@timelinedeck/core/filters'
import { connectDeck } from '@timelinedeck/core/wire-deck'
import { applyChange, minimumWidth, planLink, transferTile } from '@timelinedeck/core/workspace'
import { samplePosts } from '@timelinedeck/core/sample-posts'
import { columnUrl, validState, webAddress } from '@timelinedeck/core/model'
import { port } from './port.mjs'
import { readLiteSettings } from './settings.mjs'
import { createRefresh } from './refresh.mjs'
import { liteStart } from './start.mjs'
import { postMenu } from './links.mjs'
import { route, sharedSettings } from '../electron/src/shared-settings.ts'

window.liteStart = liteStart
window.litePostMenu = postMenu
window.liteLink = planLink

// The shell owns both the clock and the progress bars. Send only the action
// back to C# and paint all clocks that changed together in one React batch.
const refresh = createRefresh()
const listeners = new Set()
const timers = new Map()
let frame
window.liteRefresh = (input) => {
  const result = refresh(input)
  if (input.type === 'close') timers.delete(input.sender)
  if (input.type !== 'tick' && input.type !== 'finish') return result
  const timer = input.type === 'finish' ? result : result.timer
  if (input.remote) return { timer, command: result?.command }
  if (timer) {
    const { sender, key, profile } = input
    timers.set(sender, { key, profile, type: 'timer', value: JSON.stringify(timer) })
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      for (const signal of timers.values()) for (const receive of listeners) receive(signal)
      timers.clear()
    })
  }
  return result?.command
}

window.readLiteSettings = (text) => {
  try {
    return readLiteSettings(text)
  } catch {
    return 'invalid'
  }
}

window.liteWebAddress = (state, deck, { tile, url, shift }) => {
  const address = webAddress(url)
  if (!address) return null
  if (shift && state.prefs.preferredBrowser === 'web')
    return planLink(state, deck, address, undefined, { type: 'adjacent', tile })
  return { deck, tile, url: address, change: { type: 'edit-column', id: tile, patch: { url: address } } }
}

window.reduceChange = (state, { deck, change, clear }) => {
  for (const k of clear) change.patch[k] = undefined
  const updated = sharedSettings(applyChange(state, deck, change), state)
  if (!validState(updated)) return null
  if (change.type === 'profile' && 'handle' in change.patch) {
    const owner = updated.profiles.find((p) => p.id === change.id)
    for (const deck of updated.decks) {
      for (const column of deck.columns) {
        if (owner && column.profile === owner.id && column.self) column.url = columnUrl(column, owner)
      }
    }
  }
  return updated
}

window.liteMinimum = (state) => minimumWidth(state.decks.find((d) => d.id === state.active), state.prefs)
let incomingTile
window.moveLiteTile = (state, tile, destination) => {
  if (destination.point) {
    if (!window.liteInsertion) return null
    destination.drop = window.liteInsertion(destination.point, true) ?? undefined
  }
  const updated = sharedSettings(transferTile(state, state.active, tile, destination), state)
  if (updated === state || !validState(updated)) return null
  if (destination.point) incomingTile = tile
  return updated
}

const connected = connectDeck(port).then(({ client, close, request, on }) => {
  if (client.capabilities.storage) {
    client.capabilities.extensions = {
      extensions: (command) => request('extensions', command, 300000),
      extensionPopup: (tile, key, anchor) => request('extensions', { action: 'popup', tile, key, anchor }, 300000),
    }
    client.capabilities.downloads = {
      downloads: (action) => request('downloads', { action }, 300000),
    }
    client.capabilities.browser = {
      async pickBrowser() {
        const id = await request('picker', { kind: 'browser' }, 300000)
        if (id !== null && typeof id !== 'string') throw Error('Invalid browser selection')
        return id
      },
    }
    client.capabilities.help = async (action) => {
      const result = await request('help', { action }, 300000)
      if (result !== null && typeof result !== 'string') throw Error('Invalid help response')
      return result ?? undefined
    }
  }
  client.capabilities.openDeck = (id) => request('openDeck', { id })
  client.capabilities.caption = (action) => port.send(JSON.stringify({ v: 1, kind: 'event', name: 'caption', action }))
  client.capabilities.watchCaptionExit = (height) =>
    port.send(JSON.stringify({ v: 1, kind: 'event', name: 'watchCaptionExit', height }))
  client.capabilities.tileDrag = {
    dragTile(deck, point) {
      port.send(JSON.stringify({ v: 1, kind: 'event', name: 'drag', deck, point }))
    },
    onTileDrag(listener) {
      window.liteInsertion = listener
      return () => {
        delete window.liteInsertion
      }
    },
    dropTile(deck, tile, point) {
      return request('dropTile', { deck, tile, point })
    },
  }
  window.addEventListener('pagehide', close)
  let posts = samplePosts
  const boot = client.boot
  client.boot = async () => {
    const data = await boot()
    posts = data.demoPosts ?? samplePosts
    return { ...data, demoPosts: posts }
  }
  const snapshots = client.onSnapshot
  client.onSnapshot = (receive) => snapshots((snapshot) => {
    if (!incomingTile) return receive(snapshot)
    // Commit the incoming layout before yielding to the next animation frame.
    incomingTile = undefined
    flushSync(() => receive(snapshot))
  })
  const sync = client.sync
  client.sync = (layout) => {
    const mounts = layout.mounts.map((mount) => {
      const filter = mount.display?.filter
      const lookupRegions = mount.mode === 'column' && (showsRegions(filter) || filtersBy(filter, 'regions'))
      return { ...mount, lookupRegions, sharedPath: route(mount) }
    })
    sync({ ...layout, mounts })
  }
  const subscribe = client.onSignal
  client.onSignal = (receive) => {
    const unsubscribe = subscribe(receive)
    listeners.add(receive)
    return () => {
      listeners.delete(receive)
      unsubscribe()
    }
  }
  const demoListeners = new Set()
  window.liteDemo = (post, action) => {
    posts = action ? posts.map((p) => (p.id === post.id ? { ...p, [action]: !p[action] } : p)) : [post, ...posts]
    return posts
  }
  on('posts', (next) => {
    posts = next
    for (const fn of demoListeners) fn(posts)
  })
  client.capabilities.demo = {
    demo: (post, action) => request('demo', { post, action }),
    onPosts(fn) {
      demoListeners.add(fn)
      fn(posts)
      return () => demoListeners.delete(fn)
    },
  }
  client.capabilities.postMenu = {
    postMenu(selection, body, author, tile) {
      const target = { text: selection || body, body, author: selection ? '' : author }
      port.send(JSON.stringify({ v: 1, kind: 'event', name: 'postMenu', tile, target }))
    },
  }
  // A menu stays open for as long as the user needs.
  client.capabilities.menu = { menu: (items) => request('menu', { items }, 3600000) }
  client.capabilities.detachSearch = (profile, url) =>
    port.send(JSON.stringify({ v: 1, kind: 'event', name: 'detachSearch', profile, url }))
  client.capabilities.closePanel = () => port.send(JSON.stringify({ v: 1, kind: 'event', name: 'closePanel' }))
  window.deck = client
  return client
})
window.deck = { boot: () => connected.then((client) => client.boot()) }
