// X listens for activation of the notifications page. A visible embedded
// column can stay unfocused for its entire lifetime. Keep keyboard focus in
// the reader's current view and let X perform its own read acknowledgement.
let lastRow: Element | null = null
let lastBadge = 0
let retryAt = 0

// X may put the number on the link, in a nested accessible label, or
// in the badge text. An unmounted navigation bar gives no observation.
export function notificationBadge() {
  const link = document.querySelector<HTMLAnchorElement>('a[data-testid=AppTabBar_Notifications_Link]')
  if (!link) return
  const badge = link.querySelector(
    '[aria-label*="未読"],[aria-label*="unread" i],[aria-label*="新しい通知"],[data-testid=unread]',
  )
  const labels = [
    badge?.getAttribute('aria-label'),
    link.getAttribute('aria-label'),
    badge?.textContent,
    link.textContent,
  ]
  for (const text of labels) {
    const digits = text?.normalize('NFKC').match(/\d+(?:,\d{3})*/)?.[0]
    if (digits) return { link, count: Number(digits.replaceAll(',', '')) }
  }
  return { link, count: badge ? 1 : 0 }
}

export function firstNotification() {
  return document.querySelector('main [data-testid=notification],main article[data-testid=tweet]')
}

export function acknowledgeNotifications(observation: ReturnType<typeof notificationBadge>) {
  if (scrollY > 5 || document.hidden || document.querySelector('[role=dialog]')) return
  const row = firstNotification()
  if (!row || !row.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return
  const rect = row.getBoundingClientRect()
  if (!rect.height || rect.bottom <= 0 || rect.top >= innerHeight) return
  const { link, count = 0 } = observation ?? {}
  const now = Date.now()
  if (lastRow === row && lastBadge === count && (!count || now < retryAt)) return
  if (lastBadge && !count) retryAt = 0
  lastRow = row
  lastBadge = count
  document.dispatchEvent(new Event('visibilitychange'))
  window.dispatchEvent(new Event('focus'))
  // Re-select only this exact route, never change tabs or move a scrolled column.
  if (count && link?.pathname === location.pathname && link.origin === location.origin && now >= retryAt) {
    retryAt = now + 60000
    link.click()
  }
}
