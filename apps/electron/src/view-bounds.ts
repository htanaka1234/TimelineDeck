import type { Box, Mount } from '@timelinedeck/core/model'

export function clipView(
  box: NonNullable<Mount['box']>,
  leftEdge: number,
  [width, height]: number[],
): Box | undefined {
  const clip = box.clip ?? box
  const x = Math.max(leftEdge, clip.x)
  const y = Math.max(0, clip.y)
  const right = Math.min(clip.x + clip.width, width)
  const bottom = Math.min(clip.y + clip.height, height)
  if (right > x && bottom > y) return { x, y, width: right - x, height: bottom - y }
}
