// Run only the Native AOT entry probe, never the normal UI or a user's profile.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const probe = resolve(process.argv[2])
const rounds = Number(process.argv[3] ?? 8)
assert.ok(Number.isInteger(rounds) && rounds > 0)
const dir = await mkdtemp(join(dirname(probe), 'entry-'))
async function run(exe, trial, mode) {
  if (process.argv.includes('--settle')) await delay(1200)
  const start = performance.timeOrigin + performance.now()
  const { stdout } = await promisify(execFile)(exe, ['--entry-probe'], { timeout: 10000 })
  const { type, created, bootstrapBefore, bootstrapAfter, ...times } = JSON.parse(stdout)
  assert.equal(type, 'entry')
  assert.equal(bootstrapBefore, false)
  assert.equal(bootstrapAfter, true)
  const clock = process.argv.includes('--clock') ? { created } : {}
  console.log(JSON.stringify({ trial, mode, ...clock, spawn: created - start, ...times }))
}
try {
  for (const file of await readdir(dirname(probe)))
    if (file.endsWith('.dll')) await copyFile(join(dirname(probe), file), join(dir, file))
  for (let trial = 1; trial <= rounds; trial++) {
    const exe = join(dir, 'Lite-' + trial + '.exe')
    const moved = join(dir, 'Moved-' + trial + '.exe')
    await copyFile(probe, exe)
    if (trial % 2 === 0) await readFile(exe)
    await run(exe, trial, trial % 2 === 0 ? 'read' : 'copy')
    await run(exe, trial, 'again')
    await rename(exe, moved)
    await copyFile(probe, exe)
    const cases = [[moved, 'renamed'], [exe, 'replaced']]
    if (trial % 2 === 0) cases.reverse()
    for (const [file, mode] of cases) await run(file, trial, mode)
  }
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
}
