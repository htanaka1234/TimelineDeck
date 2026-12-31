import { parseSettings } from '@timelinedeck/core/settings'
import { sharedSettings } from '../electron/src/shared-settings.ts'

// Only the model crosses the import boundary. Storage locations belong to the running host.
export function readLiteSettings(text) {
  const { state } = parseSettings(text, { profile: '', session: '' })
  const { profiles, primary, decks, active, searches, prefs } = sharedSettings(state)
  const json = JSON.stringify({ profiles, primary, decks, active, searches, prefs }, (key, value) =>
    /^(?:cookies?|extensions?|storage|__proto__)$/i.test(key) ? undefined : value,
  )
  return JSON.parse(json)
}
