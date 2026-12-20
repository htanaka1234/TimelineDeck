import { createRequire } from 'node:module'
import path from 'node:path'
import type { MacWindow } from './mac-window.ts'

export const isWindows = process.platform === 'win32'
export const isMac = process.platform === 'darwin'
export const isLinux = process.platform === 'linux'
export type Koffi = typeof import('koffi')
export type NativeLibraries = ReturnType<typeof nativeLibraries>

export function nativeLibraries(root: string, resources?: string) {
  const load = createRequire(path.join(root, 'package.json'))
  const dir = resources ?? path.join(root, 'node_modules/.cache/timelinedeck', process.arch)
  return {
    window: path.join(dir, 'window.dll'),
    loadMacWindow: (): MacWindow => load(path.join(dir, 'mac-window.node')),
    loadKoffi: (): Koffi => load(resources ? path.join(resources, 'koffi.node') : 'koffi'),
  }
}
