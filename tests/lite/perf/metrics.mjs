export function family(root, parents) {
  const ids = new Set([root])
  for (const id of ids) for (const [pid, parent] of parents) if (parent === id) ids.add(pid)
  return ids
}

// Negative timestamps belong to the transition. Keep both 60 s windows so
// the first request after a suspended page wakes up remains visible.
export function requestWindows({ ms, leadMs = 0 }) {
  return {
    immediate: ms.filter((at) => at >= -leadMs && at < 60000 - leadMs).length,
    transition: ms.filter((at) => at < 0).length,
    steady: ms.filter((at) => at >= 0).length,
  }
}

export function summarize(start, end) {
  let cpuMs = 0,
    cycles = 0,
    privateBytes = 0,
    workingSet = 0
  const changed = []
  for (const [id, p] of end) {
    privateBytes += p.privateBytes
    workingSet += p.workingSet
    const initial = start.get(id)
    if (initial) {
      cpuMs += p.cpuMs - initial.cpuMs
      cycles += p.cycles - initial.cycles
    } else changed.push(id)
  }
  for (const id of start.keys()) if (!end.has(id)) changed.push(id)
  return {
    cpuMs: changed.length ? null : cpuMs,
    cycles: changed.length || !Number.isFinite(cycles) ? null : cycles,
    privateBytes,
    workingSet,
    changed,
    processes: end.size,
  }
}
