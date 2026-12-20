import { regionCode } from '@timelinedeck/core/filters'
import type { ProfileAction, ProfilePreview } from '@timelinedeck/core/layout'

// Only use the profile owner's control. A profile may also contain posts,
// recommendations and other accounts' follow buttons.
function profileControl(main: Element, account: RegExp) {
  for (const button of main.querySelectorAll<HTMLElement>('button[data-testid], [role=button][data-testid]')) {
    if (
      button.closest('article,[data-testid=UserCell],[data-testid=sidebarColumn],[role=dialog]') ||
      !account.test(button.getAttribute('aria-label') ?? '') ||
      !button.checkVisibility({ visibilityProperty: true }) ||
      button.matches(':disabled,[aria-disabled=true]')
    )
      continue
    const action = button.dataset.testid?.match(/^\d+-(follow|unfollow|pending)$/)?.[1]
    if (action === 'follow' || action === 'unfollow' || action === 'pending') return { button, action } as const
  }
}

export function watchProfile(report: (preview: ProfilePreview) => void) {
  const handle = location.pathname.slice(1).toLowerCase()
  const account = new RegExp('@' + handle + '\\b', 'i')
  const observer = new MutationObserver(readProfile)
  let previous: ProfilePreview | undefined
  let confirming = false

  function profile() {
    if (location.href.toLowerCase() !== 'https://x.com/' + handle) return
    return document.querySelector('[data-testid=primaryColumn]') ?? document.querySelector('main')
  }
  function readProfile() {
    const main = profile()
    if (!main) return
    if (confirming) {
      const confirm = document.querySelector<HTMLElement>('[data-testid=confirmationSheetConfirm]')
      const sheet = confirm?.closest('[role=alertdialog],[role=dialog],[data-testid=confirmationSheetDialog]')
      if (
        confirm &&
        sheet &&
        account.test(sheet.textContent ?? '') &&
        /^(?:Unfollow|フォロー解除(?:する)?|フォローを解除(?:する)?)$/i.test(confirm.innerText.trim())
      ) {
        confirming = false
        confirm.click()
        return
      }
    }
    const read = (selector: string) =>
      main.querySelector<HTMLElement>(selector)?.innerText.replace(/\s+/g, ' ').trim() ?? ''
    const following = read('a[href="/' + handle + '/following" i]')
    const followers = read('a[href="/' + handle + '/verified_followers" i],a[href="/' + handle + '/followers" i]')
    const action = profileControl(main, account)?.action
    const partial = !following || !followers
    if (partial && !action && !previous?.action) return
    const counts = [following, followers].filter(Boolean).join(' · ').slice(0, 120)
    const text = read('[data-testid=UserDescription]').slice(0, 600)
    const heading = read('[data-testid=UserName]')
    const label = account.test(heading) ? heading.split(account)[0].trim().slice(0, 100) : undefined
    const image = main.querySelector<HTMLImageElement>(
      `[data-testid="UserAvatar-Container-${handle}" i] img, a[href="/${handle}/photo" i] img`,
    )?.src
    if (
      previous?.text === text &&
      previous.counts === counts &&
      previous.action === action &&
      previous.partial === partial &&
      previous.label === label &&
      previous.image === image
    )
      return
    previous = { text, counts, label, image, action, partial }
    report(previous)
  }
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributeFilter: ['aria-label', 'data-testid', 'aria-disabled', 'disabled', 'href', 'hidden', 'src'],
      })
      readProfile()
    },
    { once: true },
  )
  return (action: ProfileAction) => {
    const main = profile()
    if (!main || confirming || document.querySelector('[role=dialog],[role=alertdialog]')) return
    const control = profileControl(main, account)
    if (!control || control.action !== action || previous?.action !== action) return
    confirming = action === 'unfollow'
    control.button.click()
  }
}

// The "Account based in" row is distinct from profile location and "Connected via".
export function watchRegion(report: (region: string) => void) {
  const row = /^(?:Account based in|アカウントの所在地|アカウントの拠点|アカウントの所在国)\s*[:：]?\s*(.*)$/i
  const observer = new MutationObserver(read)
  let done = false
  function read() {
    if (done) return
    for (const root of document.querySelectorAll<HTMLElement>(
      '[role=dialog], main, [data-testid=primaryColumn]',
    )) {
      const lines = root.innerText
        .split(/\n+/)
        .map((text) => text.trim())
        .filter(Boolean)
      for (const [i, text] of lines.entries()) {
        const match = text.match(row)
        if (!match) continue
        const value = match[1] || lines[i + 1]
        if (!value) continue
        const region = regionCode(value)
        if (region === 'unknown') continue
        done = true
        observer.disconnect()
        report(region)
        return
      }
    }
  }
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
      read()
    },
    { once: true },
  )
}
