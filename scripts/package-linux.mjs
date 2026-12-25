import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setFuses } from './fuses.mjs'

if (process.platform !== 'linux' || process.arch !== 'x64' || (process.argv[2] && process.argv[2] !== 'x64'))
  throw Error('The Linux package requires Linux x64 and x64 Node.js')

const { name, productName, version, description, license } = JSON.parse(await readFile('package.json', 'utf8'))
const {
  devDependencies: { electron },
} = JSON.parse(await readFile('apps/electron/package.json', 'utf8'))
const manifest = JSON.stringify({ name, productName, version, description, license, main: 'main.cjs' })
const [bundle] = await packager({
  dir: 'dist',
  out: 'out',
  name: productName,
  appVersion: version,
  platform: 'linux',
  arch: 'x64',
  electronVersion: electron,
  // A previous Windows or macOS build can leave its manifest and icons in dist.
  ignore: /\.(ico|icns|dll|node)$/i,
  afterExtract: [setFuses],
  afterCopy: [({ buildPath }) => writeFile(path.join(buildPath, 'package.json'), manifest)],
  asar: true,
  prune: false,
  overwrite: true,
})

const cwd = path.dirname(bundle)
const archive = path.basename(bundle) + '.tar.gz'
execFileSync('tar', ['-czf', archive, path.basename(bundle)], { cwd })
await writeFile(path.join(cwd, archive + '.sha256'), execFileSync('sha256sum', [archive], { cwd }))
console.log(bundle + '.tar.gz')
