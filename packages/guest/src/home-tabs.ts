import type { Display } from '@timelinedeck/core/model'

export function homeTabs() {
  return Array.from(
    document.querySelectorAll<HTMLElement>(':is(main, [data-testid=TopNavBar]) [role=tablist] [role=tab]'),
  ).filter((el) => !el.closest('article, [role=dialog], [data-testid=sidebarColumn]'))
}

export function homeTab(kind: NonNullable<Display['homeTab']>) {
  const label = kind === 'following' ? /^(フォロー中|following)$/i : /^(おすすめ|for you)$/i
  return homeTabs().find((el) =>
    [el.textContent, el.getAttribute('aria-label')].some((v) => label.test(v?.trim() ?? '')),
  )
}
