import restart from '../electron/shared/restart.cjs'
import { build } from 'esbuild'
import { buildIcons } from '../../scripts/icons.mjs'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { initialState, register, id } from '@timelinedeck/core/model'
import { timeline, performanceColumns } from '../../tests/timeline-fixture.cjs'
import { fileURLToPath } from 'node:url'
import scripts from './scripts.json' with { type: 'json' }

const dir = fileURLToPath(new URL('.', import.meta.url))
process.chdir(dir)
await mkdir('dist/ui', { recursive: true })
const options = {
  absWorkingDir: dir,
  outdir: 'dist',
  bundle: true,
  minify: true,
  target: 'chrome140',
  define: { 'process.env.NODE_ENV': '"production"' },
}
const { 'guest-light': light, ...entryPoints } = scripts
const sharedSource = (name) => readFile('../electron/shared/' + name, 'utf8')
// Bundle the common SPA adapter with Air. No dynamic evaluation in the WebView.
await build({
  ...options,
  entryPoints,
  plugins: [
    {
      name: 'shared-timelines',
      setup(builder) {
        builder.onResolve({ filter: /^shared-timelines$/ }, () => ({ path: 'adapter', namespace: 'shared' }))
        builder.onLoad({ filter: /.*/, namespace: 'shared' }, async () => ({
          contents: `
        export function discover(){
          ${await sharedSource('mixed-ui.js')}
          ${await sharedSource('multi-ui.js')}
          ${await sharedSource('discover.js')}
        }
        ${await sharedSource('settle.js')}
        ${await sharedSource('recovery-frame.js')}
        ${restart.alignColumns}
        export async function align(saved){
          recoveryFrames()
          try {await alignColumns(saved,false,reconcile)} finally {window.finishRecoveryFrames?.()}
        }
      `,
        }))
      },
    },
  ],
})
await build({
  ...options,
  entryPoints: { 'guest-light': light },
  alias: { re2js: './guest-words.mjs' },
})
const html = await readFile(new URL(import.meta.resolve('@timelinedeck/web/index.html')), 'utf8')
await writeFile('dist/ui/index.html', html)
const common = await readFile(new URL(import.meta.resolve('@timelinedeck/web/style.css')), 'utf8')
const lite = await readFile('ui.css', 'utf8')
await writeFile('dist/ui/style.css', common + '\n' + lite)
await buildIcons('dist')
await cp('dist/mark-64.png', 'dist/ui/mark-64.png')
await cp('../../tests/lite/perf/account.html', 'dist/account.html')
await cp('../../tests/lite/media.html', 'dist/media.html')
await cp('../../tests/lite/lookup.html', 'dist/lookup.html')
await cp('../../tests/lite/perf/filter.html', 'dist/filter.html')
await cp('../../assets', 'dist/ui/assets', { recursive: true })
await writeFile('dist/demo.json', JSON.stringify(initialState()))
for (const n of [4, 24]) {
  const profile = { id: id(), handle: 'perf', name: 'Test', badge: 'T', color: '#3388cc' }
  const state = register(initialState(), profile)
  state.prefs.idleMinutes = 0
  state.prefs.widePostText = false
  state.decks[0].columns = performanceColumns(profile, n)
  const pages = Object.fromEntries(state.decks[0].columns.map((c, i) => [c.id, timeline(n + '-' + i, true)]))
  await writeFile('dist/' + n + '-pages.json', JSON.stringify(pages))
  await writeFile('dist/' + n + '.json', JSON.stringify(state))
}
