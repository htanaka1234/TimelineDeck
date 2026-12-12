import { ipcRenderer as ipc } from 'electron'
import { snoozeTopics, type Topic } from './model'

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
async function waitFor<T>(find: () => T) {
  for (let i = 0; i < 50; i++) {
    const result = find()
    if (result) return result
    await delay(200)
  }
}

function homeTabs() {
  return [...document.querySelectorAll<HTMLElement>('main nav [role=tablist] [role=tab]')].filter(
    (el) => !el.closest('article'),
  )
}
function forYou() {
  return homeTabs().find((el) => /^(おすすめ|for you)$/i.test(el.textContent?.trim() ?? ''))
}
function topicsDialog() {
  const dialog = document.querySelector<HTMLElement>('[role=dialog]')
  return dialog && /スヌーズするトピック|snooze topics|topics to snooze/i.test(dialog.textContent ?? '')
    ? dialog
    : null
}
function toggle(topic: Topic) {
  const names: readonly string[] = snoozeTopics[topic]
  const norm = (s: string) => s.toLowerCase().replace(/ and /g, ' & ').trim()
  return [...(topicsDialog()?.querySelectorAll<HTMLInputElement>('input[role=switch]') ?? [])].find((el) => {
    const name = el.getAttribute('aria-label') || el.parentElement?.parentElement?.textContent || ''
    return names.some((label) => norm(label) === norm(name))
  })
}
async function renew(topics: Topic[]) {
  const tab = await waitFor(forYou)
  if (!tab || document.querySelector('[role=dialog]')) return false
  const previous = homeTabs().find((el) => el.getAttribute('aria-selected') === 'true')?.textContent
  if (tab.getAttribute('aria-selected') !== 'true') tab.click()
  try {
    const selected = await waitFor(() => {
      const current = forYou()
      return current?.getAttribute('aria-selected') === 'true' && current.querySelector('svg') ? current : null
    })
    if (!selected) return false
    if (!topicsDialog()) selected.click()
    if (!(await waitFor(() => topicsDialog()?.querySelector('input[role=switch]')))) return false
    await delay(700)
    let changed = false
    for (const topic of topics) {
      const input = toggle(topic)
      if (input && !input.disabled && !input.checked && input.getAttribute('aria-checked') !== 'true') {
        input.click()
        changed = true
        await delay(450)
      }
    }
    if (changed) await delay(1500)
    if (!topics.every((id) => toggle(id)?.checked)) return false
    return changed ? 'changed' : 'already'
  } finally {
    topicsDialog()?.querySelector<HTMLElement>('[aria-label=閉じる],[aria-label=Close]')?.click()
    if (previous && previous !== forYou()?.textContent)
      homeTabs()
        .find((el) => el.textContent === previous)
        ?.click()
    await delay(500)
  }
}
if (process.isMainFrame && location.origin === 'https://x.com' && location.pathname === '/home') {
  ipc.once('snooze', async (_, topics: Topic[]) => {
    const result = await renew(topics).catch(() => false)
    ipc.send('snoozed', !!result, result === 'changed')
  })
}
