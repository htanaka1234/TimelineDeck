// X listens for activation of the notifications page. A visible embedded
// column can stay unfocused for its entire lifetime. Keep keyboard focus in
// the reader's current view and let X perform its own read acknowledgement.
let lastRow: Element | null = null
let lastBadge = ''
let retryAt = 0

export function firstNotification() {
  return document.querySelector('main [data-testid=notification],main article[data-testid=tweet]')
}

export function acknowledgeNotifications() {
  if (scrollY > 5 || document.hidden || document.querySelector('[role=dialog]')) return
  const row = firstNotification()
  if (!row || !row.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return
  const rect = row.getBoundingClientRect()
  if (!rect.height || rect.bottom <= 0 || rect.top >= innerHeight) return
  const link = document.querySelector<HTMLAnchorElement>('a[data-testid=AppTabBar_Notifications_Link]')
  const badge = link?.querySelector(
    '[aria-label*="未読"],[aria-label*="unread" i],[aria-label*="新しい通知"],[data-testid=unread]',
  )
  const count =
    (badge && (badge.getAttribute('aria-label') || 'unread')) ||
    link?.textContent?.match(/[0-9０-９]+\+?/)?.[0] ||
    link?.getAttribute('aria-label')?.match(/[0-9０-９]+\+?/)?.[0] ||
    ''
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
