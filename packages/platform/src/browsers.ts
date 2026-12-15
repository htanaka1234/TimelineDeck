import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { type NativeLibraries, isWindows } from './native.ts'
import type { BrowserChoice } from '@timelinedeck/core/model'

type Browser = BrowserChoice & { args: string[] }

function executable(file: unknown): file is string {
  if (typeof file !== 'string' || !/^[a-z]:\\[^":\0]+\.exe$/i.test(file)) return false
  try {
    return fs.statSync(file).isFile()
  } catch {
    return false
  }
}

// Registry entries are command lines. Only take the executable, never
// forward flags, placeholders or shell syntax to the child process.
export function browserPath(command: string) {
  const match = /^\s*(?:"([^"]+\.exe)"|([^"]+?\.exe))(?:\s|$)/i.exec(command)
  return match?.[1] ?? match?.[2]
}

function registered(resources: NativeLibraries, add: (file: string, label?: string) => void) {
  const api = resources.loadKoffi().load('advapi32.dll')
  const open = api.func('long RegOpenKeyExW(intptr_t, str16, uint32_t, uint32_t, void *)')
  const enumerate = api.func('long RegEnumKeyW(intptr_t, uint32_t, void *, uint32_t)')
  const read = api.func('long RegGetValueW(intptr_t, str16, str16, uint32_t, void *, void *, void *)')
  const close = api.func('long RegCloseKey(intptr_t)')
  const handle = Buffer.alloc(8)
  const data = Buffer.alloc(65536)
  const size = Buffer.alloc(4)
  // HKCU before HKLM. Check both registry views on 64-bit Windows.
  for (const hive of [-2147483647, -2147483646]) {
    for (const view of [0x100, 0x200]) {
      if (open(hive, 'Software\\Clients\\StartMenuInternet', 0, 0x20019 | view, handle)) continue
      const key = handle.readBigInt64LE()
      const value = (name: string) => {
        size.writeUInt32LE(data.length)
        if (read(key, name, null, 6, null, data, size)) return ''
        return data.toString('utf16le', 0, size.readUInt32LE()).split('\0')[0].trim()
      }
      try {
        for (let i = 0; !enumerate(key, i, data, 256); i++) {
          const client = data.toString('utf16le', 0, 512).split('\0')[0]
          const file = browserPath(value(client + '\\shell\\open\\command'))
          if (file) add(file, value(client))
        }
      } finally {
        close(key)
      }
    }
  }
}

// Settings (including imports) contain only a choice ID. Paths come from
// the local browser registry or the native file picker on this machine.
export class Browsers {
  static readonly extensions = ['exe']
  private entries = new Map<string, Browser>()
  private custom = new Set<string>()
  private file: string

  constructor(directory: string, resources: NativeLibraries) {
    this.file = path.join(directory, 'browsers.json')
    if (!isWindows) return
    try {
      registered(resources, (file, label) => this.add(file, label))
    } catch {
      // Keep the file picker and legacy Edge profiles available.
    }
    try {
      const files = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (Array.isArray(files)) for (const file of files) if (this.add(file)) this.custom.add(file)
    } catch {}
    this.edgeProfiles()
  }

  private add(file: string, label?: string) {
    if (!executable(file)) return
    const id = 'browser-' + createHash('sha256').update(path.normalize(file).toLowerCase()).digest('hex')
    if (!this.entries.has(id)) {
      const name = label && !label.startsWith('@') ? label : path.basename(file)
      this.entries.set(id, { id, name, path: file, args: [] })
    }
    return id
  }

  private edgeProfiles() {
    const exe = ['PROGRAMFILES(X86)', 'PROGRAMFILES', 'LOCALAPPDATA']
      .map((k) => path.join(process.env[k] || '', 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
      .find(executable)
    if (!exe) return
    this.add(exe, 'Microsoft Edge')
    const profiles = new Set(['Default'])
    try {
      const dir = path.join(process.env.LOCALAPPDATA!, 'Microsoft', 'Edge', 'User Data')
      for (const name of fs.readdirSync(dir)) if (/^Profile \d+$/.test(name)) profiles.add(name)
    } catch {}
    for (const id of profiles)
      this.entries.set(id, { id, name: 'Edge · ' + id, path: exe, args: ['--profile-directory=' + id] })
  }

  select(file: string) {
    if (!executable(file)) return
    const files = new Set([...this.custom, file])
    fs.writeFileSync(this.file, JSON.stringify([...files]))
    this.custom = files
    return this.add(file)
  }

  choices(): BrowserChoice[] {
    const entries = [...this.entries.values()]
    return entries.map(({ id, name, path }) => ({
      id,
      name: entries.some((other) => other.id !== id && other.name === name) ? path : name,
      path,
    }))
  }

  resolve(id: string) {
    const entry = this.entries.get(id)
    if (entry && executable(entry.path)) return entry
  }
}
