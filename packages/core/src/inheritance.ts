import type { Display, Profile, Tile } from './model.ts'

export type Values = Pick<Profile, 'display' | 'refreshSeconds' | 'images' | 'filter' | 'snoozedTopics'>
export type Setting = keyof Values
// Older versions remembered switched-off values in `paused` and `resume`. They are read but never written.
export type Overrides = { active: Values; paused: Values; resume?: Setting[] }

export function displayOptions({ width, sidebar, composer, header }: NonNullable<Profile['display']>) {
  return { width, sidebar, composer, header }
}

export function overridesOf(item: Profile | Tile): Overrides {
  if (item.overrides) return item.overrides
  // Older tiles contain copied values. Their original intent cannot be inferred from equality.
  const active: Values = {}
  if ('kind' in item) {
    active.display = displayOptions(item)
    active.refreshSeconds = item.refreshSeconds
  } else {
    if (item.display) active.display = item.display
    if (item.refreshSeconds !== undefined) active.refreshSeconds = item.refreshSeconds
    if (item.snoozedTopics) active.snoozedTopics = item.snoozedTopics
  }
  if (item.images) active.images = item.images
  if (item.filter) active.filter = item.filter
  return { active, paused: {} }
}

export function setOverrides({ active }: Overrides, patch: Values): Overrides {
  return { active: { ...active, ...patch }, paused: {} }
}

export function clearOverride({ active }: Overrides, key: Setting): Overrides {
  const { [key]: _, ...rest } = active
  return { active: rest, paused: {} }
}

export function resolveDisplay(base: Display, values: Values): Display {
  return {
    ...base,
    ...displayOptions(values.display ?? base),
    refreshSeconds: values.refreshSeconds ?? base.refreshSeconds,
    images: values.images ?? base.images,
    filter: values.filter ?? base.filter,
  }
}
