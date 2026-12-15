import type { DeckClient } from '@timelinedeck/core/deck'

declare global {
  interface Window {
    deck: DeckClient
  }
}
