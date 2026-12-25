// Graphics state of the whole PC, for telling a driver leak from an application leak.
import { execFile, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import koffi from 'koffi'

const self = fileURLToPath(import.meta.url)
if (process.argv[1] === self) {
  // Device creation is only comparable in a process that has not used Direct3D yet.
  const create = koffi
    .load('d3d11.dll')
    .func(
      'int D3D11CreateDevice(void*, int, void*, uint32_t, void*, uint32_t, uint32_t, _Out_ void**, _Out_ int*, _Out_ void**)',
    )
  const from = performance.now()
  const result = create(null, 1, null, 0, null, 0, 7, [null], [0], [null])
  if (result < 0) throw Error('D3D11CreateDevice 0x' + (result >>> 0).toString(16))
  console.log(performance.now() - from)
}

export function deviceMs() {
  return Number(execFileSync(process.execPath, [self], { encoding: 'utf8' }))
}

const info =
  process.platform === 'win32' && koffi.load('kernel32.dll').func('int K32GetPerformanceInfo(void*, uint32_t)')

export function kernelPools() {
  const buffer = Buffer.alloc(104)
  buffer.writeUInt32LE(buffer.length)
  if (!info(buffer, buffer.length)) throw Error('GetPerformanceInfo failed')
  const page = Number(buffer.readBigUInt64LE(80))
  return {
    pagedPool: Number(buffer.readBigUInt64LE(64)) * page,
    nonpagedPool: Number(buffer.readBigUInt64LE(72)) * page,
  }
}

// Graphics memory by process id. Integrated GPUs report most of it as shared.
export async function gpuMemory(pids) {
  const script = `(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory |
    Select-Object Name, DedicatedUsage, SharedUsage | ConvertTo-Json -Compress)`
  const { stdout } = await promisify(execFile)('powershell', ['-NoProfile', '-Command', script])
  const total = { dedicated: 0, shared: 0 }
  for (const row of [JSON.parse(stdout || '[]')].flat()) {
    if (!pids.has(Number(row.Name.match(/^pid_(\d+)_/)?.[1]))) continue
    total.dedicated += Number(row.DedicatedUsage)
    total.shared += Number(row.SharedUsage)
  }
  return total
}
