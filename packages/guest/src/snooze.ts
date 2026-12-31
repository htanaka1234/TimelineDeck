import { snoozeTopics, type Topic } from '@timelinedeck/core/model'
import { homeTab, homeTabs } from './home-tabs'

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
async function waitFor<T>(find: () => T) {
  for (let i = 0; i < 50; i++) {
    const result = find()
    if (result) return result
    await delay(200)
  }
}

function forYou() {
  return homeTab('forYou')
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
function snoozeButton() {
  const buttons = topicsDialog()?.querySelectorAll<HTMLButtonElement>('button:enabled:not([aria-disabled=true])')
  return [...(buttons ?? [])].find((button) =>
    /^(スヌーズ\s*[1-9]\d*\s*トピック|snooze\s+[1-9]\d*\s+topics?)$/i.test(button.textContent.trim()),
  )
}
export async function renew(topics: Topic[]) {
  const tab = await waitFor(forYou)
  if (!tab || document.querySelector('[role=dialog]')) return false
  const previous = homeTabs()
    .find((el) => el.getAttribute('aria-selected') === 'true')
    ?.textContent.trim()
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
    const save = changed && (await waitFor(snoozeButton))
    if (!topics.every((id) => toggle(id)?.checked)) return false
    if (!changed) return 'already'
    if (!save) return false
    save.click()
    return (await waitFor(() => !document.querySelector('[role=dialog]'))) ? 'changed' : false
  } finally {
    topicsDialog()?.querySelector<HTMLElement>('[aria-label=閉じる],[aria-label=Close]')?.click()
    if (previous && previous !== forYou()?.textContent.trim())
      homeTabs()
        .find((el) => el.textContent.trim() === previous)
        ?.click()
    await delay(500)
  }
}
