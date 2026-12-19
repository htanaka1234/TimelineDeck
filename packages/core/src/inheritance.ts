import type { Display, Profile, Tile } from './model.ts'

export type Values = Pick<Profile, 'display' | 'refreshSeconds' | 'images' | 'filter' | 'snoozedTopics'>
export type Setting = keyof Values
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

export function toggleOverride<K extends Setting>(
  current: Overrides,
  key: K,
  inherited: NonNullable<Values[K]>,
): Overrides {
  const active = { ...current.active }
  const paused = { ...current.paused }
  if (active[key] !== undefined) {
    paused[key] = active[key]
    delete active[key]
  } else {
    active[key] = paused[key] ?? inherited
    delete paused[key]
  }
  return { active, paused }
}

export function toggleAll(current: Overrides, inherited: Values): Overrides {
  const keys = Object.keys(current.active) as Setting[]
  if (keys.length) return { active: {}, paused: { ...current.paused, ...current.active }, resume: keys }
  const active: Values = {}
  const paused = { ...current.paused }
  for (const key of current.resume ?? (Object.keys(inherited) as Setting[])) {
    const value = paused[key] ?? inherited[key]
    if (value !== undefined) Object.assign(active, { [key]: value })
    delete paused[key]
  }
  return { active, paused }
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
