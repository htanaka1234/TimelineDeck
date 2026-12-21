import { connectDeck } from '@timelinedeck/core/wire-deck'
import { applyChange } from '@timelinedeck/core/workspace'
import { samplePosts } from '@timelinedeck/core/sample-posts'
import { columnUrl, validState } from '@timelinedeck/core/model'
import { port } from './port.mjs'
import { readLiteSettings } from './settings.mjs'

window.readLiteSettings = (text) => {
  try {
    return readLiteSettings(text)
  } catch {
    return 'invalid'
  }
}

window.reduceChange = (state, { deck, change, clear }) => {
  for (const k of clear) change.patch[k] = undefined
  const updated = applyChange(state, deck, change)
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

const connected = connectDeck(port).then(({ client, close }) => {
  window.addEventListener('pagehide', close)
  let posts = samplePosts
  const boot = client.boot
  client.boot = async () => ({ ...(await boot()), demoPosts: posts })
  const listeners = new Set()
  client.capabilities.demo = {
    async demo(post, action) {
      posts = action ? posts.map((p) => (p.id === post.id ? { ...p, [action]: !p[action] } : p)) : [post, ...posts]
      for (const fn of listeners) fn(posts)
    },
    onPosts(fn) {
      listeners.add(fn)
      fn(posts)
      return () => listeners.delete(fn)
    },
  }
  client.capabilities.closePanel = () => port.send(JSON.stringify({ v: 1, kind: 'event', name: 'closePanel' }))
  window.deck = client
  return client
})
window.deck = { boot: () => connected.then((client) => client.boot()) }
