import { packager } from '@electron/packager'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
const { name, version, description, productName, devDependencies, repository, updateFeed, wingetId } = JSON.parse(
  await readFile('package.json'),
)
await writeFile(
  'dist/package.json',
  JSON.stringify({ name, version, description, productName, repository, updateFeed, wingetId, main: 'main.cjs' }),
)
const arch = process.argv[2] || process.arch
if (!['x64', 'arm64'].includes(arch)) throw Error('Expected x64 or arm64')
const binding = '@koromix/koffi-win32-' + arch
const binary = path.join('node_modules', binding, 'win32_' + arch, 'koffi.node')
let native = binary
if (!existsSync(native)) {
  // npm only installs the host binding by default. Keep cross-builds outside the main dependency tree.
  const cache = path.resolve('node_modules/.cache/koffi-' + arch + '-' + devDependencies.koffi)
  native = path.join(cache, binary)
  if (!existsSync(native))
    execFileSync(
      process.execPath,
      [
        process.env.npm_execpath,
        'install',
        '--prefix',
        cache,
        '--cpu=' + arch,
        '--os=win32',
        '--ignore-scripts',
        '--no-save',
        binding + '@' + devDependencies.koffi,
      ],
      { stdio: 'inherit' },
    )
}
const dirs = await packager({
  dir: 'dist',
  out: 'out',
  name: 'MyTweetDeck',
  icon: 'dist/app.ico',
  platform: 'win32',
  arch,
  extraResource: [native],
  asar: true,
  prune: false,
  electronVersion: devDependencies.electron,
  overwrite: true,
  win32metadata: { CompanyName: 'htanaka1234', ProductName: productName, FileDescription: description },
})
console.log(dirs.join('\n'))
