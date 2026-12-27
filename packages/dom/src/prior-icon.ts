export const priorIcon: ['circle' | 'path', Record<string, string>][] = [
  ['circle', { key: 'lens', cx: '9.3', cy: '7.6', r: '5.445', strokeWidth: '1.9' }],
  ['path', { key: 'handle', d: 'M5.45 11.45 1.65 15.25', strokeWidth: '2.35' }],
  [
    'path',
    {
      key: 'repost',
      d: 'M16.55 10.65H17.35a2.65 2.65 0 0 1 2.65 2.65v6.05m-2.95-2.95L20 19.35l2.95-2.95M15.85 22.5H11.3a2.65 2.65 0 0 1-2.65-2.65v-3.6m-2.95 2.95 2.95-2.95 2.95 2.95',
      strokeWidth: '1.9',
    },
  ],
]

export function createPriorIcon() {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  for (const [tag, { key: _, strokeWidth, ...attrs }] of priorIcon) {
    const shape = document.createElementNS(ns, tag)
    shape.setAttribute('stroke-width', strokeWidth)
    for (const [name, value] of Object.entries(attrs)) shape.setAttribute(name, value)
    svg.append(shape)
  }
  return svg
}
