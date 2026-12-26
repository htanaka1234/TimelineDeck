import { packager } from '@electron/packager'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setFuses } from './fuses.mjs'
import { buildWindowHelper } from './windows.mjs'
const arch = process.argv[2] ?? process.arch
if (!['x64', 'arm64'].includes(arch)) throw Error('Expected x64 or arm64')
const { name, version, description, license, productName, homepage, repository, updateFeed, wingetId } =
  JSON.parse(await readFile('package.json'))
const {
  devDependencies: { electron },
} = JSON.parse(await readFile('apps/electron/package.json'))
const {
  dependencies: { koffi },
} = JSON.parse(await readFile('packages/platform/package.json'))
// Windows executable resources only accept four integers. Keep the full SemVer in the app and installer.
const release = /^(\d+\.\d+\.\d+)(?:-(alpha|beta)\.([1-9]\d*)(?:\.(\d)(?:\.?(\d))?)?)?$/.exec(version)
if (!release) throw Error('Expected a stable, alpha or beta version.')
const [, core, channel, serial = '0', minor = '0', hotfix = '0'] = release
// Preserve the old α2.21 spelling while accepting α2.3.1 (221, 230, 231).
const revision = (channel === 'beta' ? 32768 : 0) + Number(serial + minor + hotfix)
if (revision > 65535) throw Error('Prerelease revision exceeds the Windows version range.')
await writeFile(
  'dist/package.json',
  JSON.stringify({
    name,
    version,
    description,
    license,
    productName,
    repository: repository ?? { url: homepage },
    updateFeed,
    wingetId,
    main: 'main.cjs',
  }),
)
const binding = '@koromix/koffi-win32-' + arch
const binary = path.join('node_modules', binding, 'win32_' + arch, 'koffi.node')
let native = binary
if (!existsSync(native)) {
  // npm only installs the host binding by default. Keep cross-builds outside the main dependency tree.
  const cache = path.resolve('node_modules/.cache/koffi-' + arch + '-' + koffi)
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
        // npm applies --cpu to optional dependencies, but checks required ones against the host.
        '--save-optional',
        '--save-exact',
        '--include=optional',
        binding + '@' + koffi,
      ],
      { stdio: 'inherit' },
    )
  if (!existsSync(native)) throw Error('npm did not install the target binding: ' + native)
}
const dirs = await packager({
  dir: 'dist',
  out: 'out',
  name: productName,
  appVersion: core + '.' + revision,
  // Packager copies appVersion into the staged manifest. Electron needs the original version there.
  beforeAsar: [({ buildPath }) => copyFile('dist/package.json', path.join(buildPath, 'package.json'))],
  afterExtract: [setFuses],
  icon: 'dist/app.ico',
  platform: 'win32',
  arch,
  extraResource: [native, buildWindowHelper(arch)],
  asar: true,
  prune: false,
  electronVersion: electron,
  overwrite: true,
  win32metadata: { CompanyName: 'htanaka1234', ProductName: productName, FileDescription: description },
})
console.log(dirs.join('\n'))
