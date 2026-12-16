import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export function buildMacWindow(arch) {
  if (process.platform !== 'darwin')
    throw Error('The native macOS build requires macOS and Xcode command-line tools')
  if (arch !== 'arm64' && arch !== 'x64') throw Error('Expected arm64 or x64')
  // N-API uses the same stable C ABI in Electron and the Node used to build it.
  const node = path.resolve(path.dirname(process.execPath), '..')
  const headers = [process.env.npm_config_nodedir, node, '/usr/local', '/opt/homebrew', '/usr']
    .filter(Boolean)
    .map((root) => path.resolve(root, 'include/node'))
    .find((dir) => existsSync(path.join(dir, 'node_api.h')))
  if (!headers) throw Error('Node development headers not found; use the official Node distribution')
  const dir = path.resolve('node_modules/.cache/timelinedeck', arch)
  mkdirSync(dir, { recursive: true })
  const output = path.join(dir, 'mac-window.node')
  execFileSync(
    'xcrun',
    [
      'clang++',
      '-arch',
      arch === 'x64' ? 'x86_64' : 'arm64',
      '-std=c++17',
      '-fobjc-arc',
      '-O2',
      '-Wall',
      '-Wextra',
      '-mmacosx-version-min=12.0',
      '-bundle',
      '-undefined',
      'dynamic_lookup',
      '-framework',
      'AppKit',
      '-framework',
      'CoreGraphics',
      '-I',
      headers,
      '-o',
      output,
      fileURLToPath(new URL('../packages/platform/native/mac-window.mm', import.meta.url)),
    ],
    { stdio: 'inherit' },
  )
  return output
}
