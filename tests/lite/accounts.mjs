import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const [, , lite, perf, extra] = process.argv
assert.ok(!extra || (perf === '--media' && extra === '--check-cdn'), 'Use --media --check-cdn')
assert.ok(
  lite &&
    (!perf ||
      [
        '--account-perf',
        '--filter-perf',
        '--reading',
        '--manual-retry',
        '--addons',
        '--windows',
        '--transfer-perf',
        '--media',
        '--media-perf',
      ].includes(perf)),
  'Expected Air.exe [--account-perf|--filter-perf|--reading|--manual-retry|--addons|--windows|--transfer-perf|--media|--media-perf]',
)
const run = randomUUID().replaceAll('-', '')
const dir = join(tmpdir(), 'TD-' + run)
await mkdir(dir)
try {
  const phases = perf?.startsWith('--media')
    ? ['media-verified']
    : perf === '--windows'
      ? ['windows', 'windows-restored']
      : perf === '--addons'
        ? ['addon-settings', 'addon-removal']
        : perf === '--manual-retry'
          ? ['manual-retry']
          : ['deck-isolation', 'deleted', 'verified']
  const options = perf ? [perf, extra].filter(Boolean) : ['--first-login']
  for (const phase of phases) {
    const { stdout } = await promisify(execFile)(lite, ['--verify-accounts', ...options], {
      env: { ...process.env, LITE_ACCOUNT_RUN: run },
      timeout: perf === '--media-perf' ? 360000 : 120000,
    })
    process.stdout.write(stdout)
    const rows = stdout
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line))
    if (extra === '--check-cdn')
      assert.deepEqual(
        rows.filter((r) => r.type === 'cdn').map((r) => r.format),
        ['image', 'mp4'],
      )
    assert.ok(
      rows.some((row) => row.type === phase),
      'Missing ' + phase,
    )
    if (perf === '--media-perf') assert.equal(rows.find((r) => r.type === 'media-perf')?.samples.length, 50)
    if (phase === 'verified' && perf === '--transfer-perf')
      assert.equal(rows.find((r) => r.type === 'transfer-perf')?.samples?.length, 50)
    if (perf === '--reading') {
      assert.ok(rows.some((r) => r.type === 'reading'))
      break
    }
    if (phase === 'verified' && perf === '--filter-perf')
      assert.equal(rows.find((r) => r.type === 'filter')?.samples?.length, 50)
    if (phase === 'verified' && perf === '--account-perf') {
      assert.equal(rows.find((row) => row.type === 'authenticated-paint')?.samples.length, 50)
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
