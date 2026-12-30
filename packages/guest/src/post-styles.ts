import { siteFontFamily } from '@timelinedeck/dom/site-font'
import type { Preferences } from '@timelinedeck/core/model'

export function postStyles(en: boolean, prefs?: Pick<Preferences, 'siteFont' | 'siteFontFamilies' | 'fontSize'>) {
  return [
    `[data-deck-filter=hide]{display:none!important}
    [data-deck-filter=pending]{overflow:hidden!important;height:36px!important;display:block!important;text-align:center}
    [data-deck-filter=pending]>*{display:none!important}
    [data-deck-filter=pending]::before{content:"${en ? 'Checking region…' : '国・地域を確認中…'}";font:13px/36px system-ui;opacity:.65}
    [data-deck-region]::after{content:" · " attr(data-deck-region);font-size:.9em;opacity:.88}`,
    '[data-deck-stem]{translate:var(--deck-stem-shift) 0!important}',
    '[data-deck-wide]{margin-left:calc(-1 * var(--deck-indent))!important;width:calc(100% + var(--deck-indent))!important;max-width:calc(100% + var(--deck-indent))!important;padding-top:var(--deck-gap)!important}',
    prefs?.siteFont
      ? `body :is(div, span, a, p, strong, b, small, time, label, button, input, textarea, select, h1, h2, h3):not([class^="deck-"], [class^="deck-"] *, #deck-media, #deck-media *) {font-family:${siteFontFamily(prefs)}!important}`
      : '',
    prefs?.fontSize
      ? `[data-testid=tweetText], [data-testid=tweetText] :is(span, a) {
          font-size:${prefs.fontSize}px!important; line-height:1.55!important
        }`
      : '',
  ].join('\n')
}
