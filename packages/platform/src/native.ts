import { createRequire } from 'node:module'
import path from 'node:path'

export const isWindows = process.platform === 'win32'
export type Koffi = typeof import('koffi')
export type NativeLibraries = ReturnType<typeof nativeLibraries>

export function nativeLibraries(root: string, resources?: string) {
  const load = createRequire(path.join(root, 'package.json'))
  const dir = resources ?? path.join(root, 'node_modules/.cache/timelinedeck', process.arch)
  return {
    window: path.join(dir, 'window.dll'),
    loadKoffi: (): Koffi => load(resources ? path.join(resources, 'koffi.node') : 'koffi'),
  }
}
