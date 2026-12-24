import { listId, type State } from '@timelinedeck/core/model'

const key = 'list-names'
let names: Record<string, string> | undefined

// A list outside the window has no page yet, so its title needs the last known name.
export function savedListNames() {
  if (names) return names
  try {
    names = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, string>
  } catch {
    names = {}
  }
  return names
}
export function saveListName(list: { id: string; name: string }, state: State) {
  const used = new Set(state.decks.flatMap((deck) => deck.columns.map((column) => listId(column.url))))
  const saved = { ...savedListNames(), [list.id]: list.name }
  names = Object.fromEntries(Object.entries(saved).filter(([id]) => used.has(id)))
  try {
    localStorage.setItem(key, JSON.stringify(names))
  } catch {
    // The name is shown again once the list loads.
  }
}
