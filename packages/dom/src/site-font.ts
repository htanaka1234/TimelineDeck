import { siteFonts, type Preferences } from '@timelinedeck/core/model'

export function siteFontFamily({ siteFont, siteFontFamilies }: Preferences) {
  if (!siteFont) return undefined
  const fallback = siteFonts[siteFont].family
  const name = siteFontFamilies?.[siteFont]
  return name ? `"${CSS.escape(name)}", ${fallback}` : fallback
}
