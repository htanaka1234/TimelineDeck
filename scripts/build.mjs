import { build } from 'esbuild'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import pngToIco from 'png-to-ico'
import { buildWindowHelper } from './windows.mjs'
import { buildMacWindow } from './mac-window.mjs'

if (process.platform === 'win32') buildWindowHelper(process.arch)
if (process.platform === 'darwin') buildMacWindow(process.arch)
await mkdir('dist', { recursive: true })
const notices = ['TimelineDeck\n' + (await readFile('LICENSE', 'utf8')), await readFile('NOTICE.txt', 'utf8')]
notices.push('Koffi\n' + (await readFile('node_modules/koffi/LICENSE.txt', 'utf8')))
for (const pkg of ['electron', 'react', 'react-dom', 'scheduler', 'lucide-react', 'yauzl', 'pend', 're2js']) {
  notices.push(pkg + '\n' + (await readFile('node_modules/' + pkg + '/LICENSE', 'utf8')))
}
await writeFile('dist/notices.txt', notices.join('\n\n'))
await Promise.all([
  build({
    entryPoints: [
      'apps/electron/src/main.ts',
      'apps/electron/src/preload.ts',
      'apps/electron/src/ubol-worker.ts',
      'apps/electron/src/action-preload.ts',
      'apps/electron/src/web-input.ts',
      'apps/electron/src/popup-preload.ts',
      'apps/electron/src/capture-preload.ts',
      'apps/electron/src/guest.ts',
      'apps/electron/src/snooze.ts',
      'apps/electron/src/about.ts',
    ],
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    target: 'node24',
    external: ['electron', 'koffi'],
    outExtension: { '.js': '.cjs' },
  }),
  build({
    entryPoints: ['@timelinedeck/web/ui'],
    bundle: true,
    outfile: 'dist/ui.js',
    minify: true,
    legalComments: 'eof',
    target: 'chrome140',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  cp('assets', 'dist/assets', { recursive: true }),
  cp(new URL(import.meta.resolve('@timelinedeck/web/index.html')), 'dist/index.html'),
  cp(new URL(import.meta.resolve('@timelinedeck/web/style.css')), 'dist/style.css'),
])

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
  const file = 'dist/mark-' + size + '.png'
  await writeFile(file, PNG.sync.write(png))
  icons.push(file)
}
await writeFile('dist/app.ico', await pngToIco(icons))
