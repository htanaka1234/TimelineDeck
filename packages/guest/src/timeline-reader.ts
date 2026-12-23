import { atBase, type Display } from '@timelinedeck/core/model'
import { homeTab } from './home-tabs'
import { timelinePosts } from './timeline-filter'

export function watchTimeline(
  url: string,
  tab: Display['homeTab'],
  send: (posts: ReturnType<typeof timelinePosts>) => void,
) {
  let previous = ''
  let timer: number | undefined
  function publish() {
    timer = undefined
    const selected = !tab || homeTab(tab)?.getAttribute('aria-selected') === 'true'
    const posts = selected && atBase(location.href, url) ? timelinePosts() : []
    const snapshot = JSON.stringify(posts)
    if (snapshot === previous) return
    previous = snapshot
    send(posts)
  }
  const observer = new MutationObserver(() => {
    if (timer === undefined) timer = window.setTimeout(publish, 120)
  })
  observer.observe(document, {
    childList: true,
    characterData: true,
    subtree: true,
    attributeFilter: ['aria-label', 'aria-selected', 'data-testid', 'lang', 'href', 'alt', 'datetime', 'role'],
  })
  publish()
}
