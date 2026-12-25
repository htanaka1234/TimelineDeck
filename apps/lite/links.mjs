import { postMenu as menu } from '@timelinedeck/core/menus'

export function postMenu(state, deck, tile, target, en, page) {
  const items = menu(state, deck, tile, target, en, page ?? undefined)
  return items.length ? items : null
}
