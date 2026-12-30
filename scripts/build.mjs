import { build } from 'esbuild'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { buildIcons } from './icons.mjs'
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
      'apps/electron/src/shared-input.ts',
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
  cp('apps/electron/shared', 'dist/shared', { recursive: true }),
  cp(new URL(import.meta.resolve('@timelinedeck/web/index.html')), 'dist/index.html'),
  cp(new URL(import.meta.resolve('@timelinedeck/web/style.css')), 'dist/style.css'),
])

await buildIcons('dist')
