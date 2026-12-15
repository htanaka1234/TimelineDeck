import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { isWindows } from './native.ts'

export async function launchDetached(executable: string, args: string[]) {
  const child = spawn(executable, args, {
    shell: false,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  await new Promise<void>((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', reject)
  })
  child.unref()
}

export function findWinGet(id: string) {
  if (!isWindows || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i.test(id)) return
  const file = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'winget.exe')
  if (!fs.existsSync(file)) return
  return {
    name: 'WinGet',
    id,
    upgrade: () => launchDetached(file, ['upgrade', '--id', id, '--exact']),
  }
}
