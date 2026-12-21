import { build } from 'esbuild'
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { initialState, register, id } from '@timelinedeck/core/model'
import { timeline, performanceColumns } from '../../tests/timeline-fixture.cjs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('.', import.meta.url))
process.chdir(dir)
await mkdir('dist/ui', { recursive: true })
await build({
  absWorkingDir: dir,
  entryPoints: { 'ui/ui': '@timelinedeck/web/ui', 'ui/bridge': 'deck.mjs', guest: 'guest.mjs' },
  outdir: 'dist',
  bundle: true,
  minify: true,
  target: 'chrome140',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const html = await readFile(new URL(import.meta.resolve('@timelinedeck/web/index.html')), 'utf8')
await writeFile(
  'dist/ui/index.html',
  html.replace('<script src="ui.js">', '<script src="bridge.js"></script><script src="ui.js">'),
)
await cp(new URL(import.meta.resolve('@timelinedeck/web/style.css')), 'dist/ui/style.css')
await cp('../../tests/lite/perf/account.html', 'dist/account.html')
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
