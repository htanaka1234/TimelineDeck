import { readFileSync, readdirSync } from 'node:fs'
import { family } from '../lite/perf/metrics.mjs'

const native = process.platform === 'win32' ? (await import('../lite/perf/processes.mjs')).snapshot : linux

// Only for checking the harness in a container. Results are meant to come from Windows.
function linux(root) {
  const rows = new Map()
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      rows.set(Number(pid), stat.slice(stat.lastIndexOf(')') + 2).split(' '))
    } catch {
      // The process ended while listing.
    }
  }
  const parents = new Map([...rows].map(([pid, row]) => [pid, Number(row[1])]))
  const result = new Map()
  for (const pid of family(root, parents)) {
    const row = rows.get(pid)
    if (!row) continue
    const status = readFileSync(`/proc/${pid}/status`, 'utf8')
    const kb = (name) => Number(status.match(new RegExp(name + ':\\s+(\\d+)'))?.[1] ?? 0) * 1024
    result.set(`${pid}@${row[19]}`, {
      cpuMs: (Number(row[11]) + Number(row[12])) * 10,
      workingSet: kb('VmRSS'),
      privateBytes: kb('RssAnon'),
    })
  }
  return result
}

export function snapshot(root) {
  for (let attempt = 1; ; attempt++) {
    try {
      // The app has no child processes yet right after its launch.
      return native(root, true)
    } catch (error) {
      // A browser helper can end between listing and opening it.
      if (attempt === 5) throw error
    }
  }
}

// Processes come and go while a real page runs. Frequent samples bound the CPU
// time lost with a process that ended: at most what it used after its last sample.
export class Usage {
  constructor(root) {
    this.root = root
    this.first = snapshot(root)
    this.last = new Map(this.first)
    this.memory = []
    this.each = new Map()
    this.started = performance.now()
    this.sample()
  }
  sample() {
    const now = snapshot(this.root)
    for (const [id, value] of now) {
      this.last.set(id, value)
      if (!this.each.has(id)) this.each.set(id, [])
      this.each.get(id).push(value.privateBytes)
    }
    const sum = (key) => [...now.values()].reduce((total, value) => total + value[key], 0)
    this.memory.push({ privateBytes: sum('privateBytes'), workingSet: sum('workingSet'), processes: now.size })
  }
  finish() {
    this.sample()
    let cpuMs = 0
    for (const [id, value] of this.last) cpuMs += value.cpuMs - (this.first.get(id)?.cpuMs ?? 0)
    const seconds = (performance.now() - this.started) / 1000
    return {
      seconds,
      cpuMs,
      // 100% is one fully used logical processor.
      cpuPercent: cpuMs / seconds / 10,
      privateBytes: median(this.memory.map((row) => row.privateBytes)),
      peakPrivateBytes: Math.max(...this.memory.map((row) => row.privateBytes)),
      workingSet: median(this.memory.map((row) => row.workingSet)),
      processes: median(this.memory.map((row) => row.processes)),
      each: [...this.last].map(([id, value]) => ({
        pid: Number(id.split('@')[0]),
        cpuMs: value.cpuMs - (this.first.get(id)?.cpuMs ?? 0),
        privateBytes: median(this.each.get(id) ?? []) ?? 0,
      })),
    }
  }
}

export function median(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
