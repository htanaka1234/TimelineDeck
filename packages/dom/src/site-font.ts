import { siteFonts, type Preferences } from '@timelinedeck/core/model'

export function siteFontFamily({ siteFont, siteFontFamilies }: Pick<Preferences, 'siteFont' | 'siteFontFamilies'>) {
  if (!siteFont) return undefined
  const fallback = siteFonts[siteFont].family
  const name = siteFontFamilies?.[siteFont]
  return name ? `"${CSS.escape(name)}", ${fallback}` : fallback
}
