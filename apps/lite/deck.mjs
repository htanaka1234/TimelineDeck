import { connectDeck } from '@timelinedeck/core/wire-deck'
import { applyChange } from '@timelinedeck/core/workspace'
import { samplePosts } from '@timelinedeck/core/sample-posts'
import { port } from './port.mjs'

window.reduceChange = (state, { deck, change, clear }) => {
  for (const k of clear) change.patch[k] = undefined
  return applyChange(state, deck, change)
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
  window.deck = client
  return client
})
window.deck = { boot: () => connected.then((client) => client.boot()) }
