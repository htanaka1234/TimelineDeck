import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const [, , lite, perf] = process.argv
assert.ok(lite && (!perf || perf === '--account-perf'), 'Expected Lite.exe [--account-perf]')
const run = randomUUID()
const dir = join(tmpdir(), 'TimelineDeck-Accounts-' + run)
await mkdir(dir)
try {
  for (const phase of ['deck-isolation', 'deleted', 'verified']) {
    const { stdout } = await promisify(execFile)(lite, ['--verify-accounts', ...(perf ? [perf] : [])], {
      env: { ...process.env, LITE_ACCOUNT_RUN: run },
      timeout: 120000,
    })
    process.stdout.write(stdout)
    const rows = stdout.trim().split(/\r?\n/).map((line) => JSON.parse(line))
    assert.ok(rows.some((row) => row.type === phase), 'Missing ' + phase)
    if (phase === 'verified' && perf) {
      assert.equal(rows.find((row) => row.type === 'authenticated-paint')?.samples.length, 50)
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
