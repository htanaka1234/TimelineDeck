import { build } from 'esbuild'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import pngToIco from 'png-to-ico'
import { buildWindowHelper } from './windows.mjs'

if (process.platform === 'win32') buildWindowHelper(process.arch)
await mkdir('dist', { recursive: true })
const notices = ['TimelineDeck\n' + (await readFile('LICENSE', 'utf8')), await readFile('NOTICE.txt', 'utf8')]
notices.push('Koffi\n' + (await readFile('node_modules/koffi/LICENSE.txt', 'utf8')))
for (const pkg of ['electron', 'react', 'react-dom', 'scheduler', 'lucide-react', 'yauzl', 'pend', 're2js']) {
  notices.push(pkg + '\n' + (await readFile('node_modules/' + pkg + '/LICENSE', 'utf8')))
}
await writeFile('dist/notices.txt', notices.join('\n\n'))
await Promise.all([
  build({
    entryPoints: ['src/main.ts', 'src/preload.ts', 'src/guest.ts', 'src/snooze.ts', 'src/about.ts'],
    outdir: 'dist',
    bundle: true,
    platform: 'node',
    target: 'node24',
    external: ['electron', 'koffi'],
    outExtension: { '.js': '.cjs' },
  }),
  build({
    entryPoints: ['src/ui.tsx'],
    bundle: true,
    outfile: 'dist/ui.js',
    minify: true,
    legalComments: 'eof',
    target: 'chrome140',
    define: { 'process.env.NODE_ENV': '"production"' },
  }),
  cp('assets', 'dist/assets', { recursive: true }),
  cp('src/index.html', 'dist/index.html'),
  cp('src/style.css', 'dist/style.css'),
])

// Render the three slanted columns at each native icon size.
const icons = []
for (const size of [16, 32, 48, 64, 256]) {
  const png = new PNG({ width: size, height: size })
  for (let i = 0; i < size * size; i++) {
    const x = (((i % size) + 0.5) * 64) / size
    const y = ((Math.floor(i / size) + 0.5) * 64) / size
    if (Math.hypot(Math.max(0, Math.abs(x - 32) - 16), Math.max(0, Math.abs(y - 32) - 16)) > 16) continue
    const bar = [19, 32, 45].some(
      (b, j) =>
        Math.hypot(
          Math.max(0, Math.abs(x + (y - 32) * 0.17 - b) - 2),
          Math.max(0, Math.abs(y - 32) - [11, 16, 11][j]),
        ) < 2.5,
    )
    png.data.set(bar ? [255, 255, 255, 255] : [24, 170 - y * 0.6, 253, 255], i * 4)
  }
  const file = 'dist/mark-' + size + '.png'
  await writeFile(file, PNG.sync.write(png))
  icons.push(file)
}
await writeFile('dist/app.ico', await pngToIco(icons))
