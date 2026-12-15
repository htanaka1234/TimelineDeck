import fs from 'node:fs'
import type { State } from '@timelinedeck/core/model'
import type { Position } from '@timelinedeck/core/geometry'

// Keep the open set separate from the deck definitions. Closing a window
// removes it from the next launch without deleting its deck or last bounds.
export class WindowPositions {
  private positions = new Map<string, Position>()
  private readonly file: string
  open: string[]
  constructor(file: string, state: State) {
    this.file = file
    this.open = [state.active]
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (!Array.isArray(saved.open)) {
        this.positions.set(state.active, saved)
        return
      }
      const ids = new Set(state.decks.map((d) => d.id))
      const open = [...new Set<string>(saved.open)].filter((id) => ids.has(id))
      if (open.length) this.open = open
      // A demo-only first launch might not have written deck.json yet.
      else if (!state.profiles.length && saved.open.length === 1 && saved.positions?.[saved.open[0]])
        this.positions.set(state.active, saved.positions[saved.open[0]])
      for (const id of ids) if (saved.positions?.[id]) this.positions.set(id, saved.positions[id])
    } catch {
      // First launch or an unreadable local placement file.
    }
  }
  remember(id: string, position: Position) {
    this.positions.set(id, position)
  }
  save(open: string[], state: State) {
    if (!open.length) return
    this.open = open
    for (const id of this.positions.keys()) if (!state.decks.some((d) => d.id === id)) this.positions.delete(id)
    try {
      const tmp = this.file + '.tmp'
      fs.writeFileSync(tmp, JSON.stringify({ open, positions: Object.fromEntries(this.positions) }))
      fs.renameSync(tmp, this.file)
    } catch {
      console.warn('Could not save the window positions')
    }
  }
  get(id: string) {
    return this.positions.get(id)
  }
}
