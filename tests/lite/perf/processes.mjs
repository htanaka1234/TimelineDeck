import koffi from 'koffi'
import { family } from './metrics.mjs'

const kernel = koffi.load('kernel32.dll')
const create = kernel.func('intptr_t CreateToolhelp32Snapshot(uint32_t, uint32_t)')
const first = kernel.func('int Process32FirstW(intptr_t, void*)')
const next = kernel.func('int Process32NextW(intptr_t, void*)')
const open = kernel.func('intptr_t OpenProcess(uint32_t, int, uint32_t)')
const close = kernel.func('int CloseHandle(intptr_t)')
const times = kernel.func('int GetProcessTimes(intptr_t,void*,void*,void*,void*)')
const cycles = kernel.func('int QueryProcessCycleTime(intptr_t,void*)')
const memory = kernel.func('int K32GetProcessMemoryInfo(intptr_t,void*,uint32_t)')

// Kernel counters for a process and all of its descendants.
export function snapshot(root, single = false) {
  const handle = create(2, 0)
  const entry = Buffer.alloc(568)
  entry.writeUInt32LE(entry.length)
  const parents = new Map()
  try {
    for (let ok = first(handle, entry); ok; ok = next(handle, entry))
      parents.set(entry.readUInt32LE(8), entry.readUInt32LE(32))
  } finally {
    close(handle)
  }
  const result = new Map()
  for (const pid of family(root, parents)) {
    const h = open(0x1000, 0, pid)
    if (!h) throw Error('OpenProcess ' + pid)
    try {
      const mem = Buffer.alloc(80),
        t = Buffer.alloc(32)
      if (!memory(h, mem, 80) || !times(h, t, t.subarray(8), t.subarray(16), t.subarray(24)))
        throw Error('metrics ' + pid)
      const counter = Buffer.alloc(8)
      if (!cycles(h, counter)) throw Error('QueryProcessCycleTime ' + pid)
      result.set(pid + '@' + t.readBigUInt64LE(), {
        cycles: Number(counter.readBigUInt64LE()),
        cpuMs: Number(t.readBigUInt64LE(16) + t.readBigUInt64LE(24)) / 10000,
        workingSet: Number(mem.readBigUInt64LE(16)),
        privateBytes: Number(mem.readBigUInt64LE(72)),
      })
    } finally {
      close(h)
    }
  }
  if (!single && result.size < 2) throw Error('Missing child processes')
  return result
}
