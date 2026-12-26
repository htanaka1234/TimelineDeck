import path from 'node:path'
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses'

const executables = {
  win32: 'electron.exe',
  linux: 'electron',
  darwin: 'Electron.app/Contents/MacOS/Electron',
}

// The packager only records the asar hash that Electron checks for these systems.
export const fusesFor = (platform) => ({
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: platform !== 'linux',
  // macOS ties the key to the signature. Ad-hoc signed updates would ask for the
  // keychain password every time, and refusing it would sign every account out.
  [FuseV1Options.EnableCookieEncryption]: platform !== 'darwin',
  // --inspect stays on: Playwright drives the packaged app through it.
})

// Pass to the packager's afterExtract, before it renames and signs the executable.
export const setFuses = ({ buildPath, platform }) =>
  flipFuses(path.join(buildPath, executables[platform]), {
    version: FuseVersion.V1,
    ...fusesFor(platform),
  })
