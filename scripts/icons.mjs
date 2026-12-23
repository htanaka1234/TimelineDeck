import { writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import pngToIco from 'png-to-ico'

export async function buildIcons(output) {
  // Split: three tiles tilted 5° on a 96 × 96 canvas.
  const tilt = Math.tan((5 * Math.PI) / 180)
  const blue = [20, 136, 245]
  const cyan = [134, 247, 255]
  const white = [255, 255, 255]
  const icons = []
  for (const size of [16, 20, 24, 32, 48, 64, 128, 256]) {
    const png = new PNG({ width: size, height: size })
    const scale = size / 96
    // Fade over one output pixel at each rounded edge.
    const coverage = (x, y, halfWidth, halfHeight, radius) => {
      const dx = Math.max(0, Math.abs(x) - halfWidth + radius)
      const dy = Math.max(0, Math.abs(y) - halfHeight + radius)
      return Math.min(1, Math.max(0, 0.5 + (radius - Math.hypot(dx, dy)) * scale))
    }
    for (let i = 0; i < size * size; i++) {
      const x = ((i % size) + 0.5) / scale - 48
      const y = (Math.floor(i / size) + 0.5) / scale - 48
      const alpha = coverage(x, y, 48, 48, 23)
      if (!alpha) continue
      const u = x + y * tilt
      const tile = u < 0 ? coverage(u + 16, y, 13, 29, 5) : coverage(u - 16, Math.abs(y) - 16, 13, 13, 5)
      const color = u > 0 && y < 0 ? cyan : white
      for (let c = 0; c < 3; c++) png.data[i * 4 + c] = Math.round(blue[c] + (color[c] - blue[c]) * tile)
      png.data[i * 4 + 3] = Math.round(alpha * 255)
    }
    const file = output + '/mark-' + size + '.png'
    await writeFile(file, PNG.sync.write(png))
    icons.push(file)
  }
  await writeFile(output + '/app.ico', await pngToIco(icons))
}
