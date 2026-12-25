import { packager } from '@electron/packager'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { setFuses } from './fuses.mjs'
import { buildMacWindow } from './mac-window.mjs'

const arch = process.arch
if (arch !== 'arm64') throw new Error('The macOS package build requires arm64 Node.js')
if (process.argv[2] && process.argv[2] !== arch) throw new Error('The macOS package target must be arm64')

const { name, productName, version, description, license } = JSON.parse(await readFile('package.json', 'utf8'))
const {
  devDependencies: { electron },
} = JSON.parse(await readFile('apps/electron/package.json', 'utf8'))
const core = /^\d+\.\d+\.\d+/.exec(version)?.[0]
if (!core) throw new Error('Expected a numeric major.minor.patch version')

// Retain the full version in app.getVersion(), while using numeric bundle metadata.
await writeFile(
  'dist/package.json',
  JSON.stringify({ name, productName, version, description, license, main: 'main.cjs' }),
)

const chunk = (type, bytes) => {
  const header = Buffer.alloc(8)
  header.write(type, 0, 'ascii')
  header.writeUInt32BE(bytes.length + 8, 4)
  return Buffer.concat([header, bytes])
}
const icons = await Promise.all(
  [
    ['ic07', 128],
    ['ic08', 256],
  ].map(async ([type, size]) => chunk(type, await readFile('dist/mark-' + size + '.png'))),
)
await writeFile('dist/app.icns', chunk('icns', Buffer.concat(icons)))

const dirs = await packager({
  dir: 'dist',
  out: 'out',
  name: productName,
  appBundleId: 'io.github.htanaka1234.timelinedeck',
  appVersion: core,
  buildVersion: core,
  beforeAsar: [({ buildPath }) => copyFile('dist/package.json', path.join(buildPath, 'package.json'))],
  afterExtract: [setFuses],
  // Only the native preview build is ad-hoc signed; no distribution identity.
  ...(process.platform === 'darwin'
    ? {
        osxSign: {
          identity: '-',
          identityValidation: false,
          timestamp: 'none',
          hardenedRuntime: false,
          preAutoEntitlements: false,
          preEmbedProvisioningProfile: false,
          continueOnError: false,
        },
      }
    : {}),
  extraResource: [buildMacWindow(arch)],
  platform: 'darwin',
  arch,
  icon: 'dist/app.icns',
  asar: true,
  prune: false,
  electronVersion: electron,
  overwrite: true,
})
console.log(dirs.join('\n'))
