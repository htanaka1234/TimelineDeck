import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { _electron } from 'playwright-core'
import { initialState } from '@timelinedeck/core/model'

const { ELECTRON_RUN_AS_NODE: unused, ...env } = process.env
const args = process.argv.slice(2)
const rounds = args[0] === '--smoke' ? 1 : 10
const executables = args.slice(rounds === 1 ? 1 : 0).map((file) => path.resolve(file))
assert.equal(executables.length, 2, 'Expected baseline and candidate executable paths')
const samples = [[], []]
// Discard the first launch of each build, then balance which build goes first.
for (let round = 0; round <= rounds; round++) {
  for (const variant of round % 2 ? [0, 1] : [1, 0]) {
    const dir = await mkdtemp(path.resolve('.test-startup-'))
    await writeFile(path.join(dir, 'deck.json'), JSON.stringify(initialState()))
    const launchArgs = ['--test-deck', '--user-data-dir=' + dir]
    const start = performance.now()
    const app = await _electron.launch({
      executablePath: executables[variant],
      args: launchArgs,
      env,
      timeout: 30000,
    })
    try {
      const page = await app.firstWindow({ timeout: 15000 })
      const win = await app.browserWindow(page)
      await win.evaluate((win) => win.showInactive())
      await page.waitForSelector('.app .column', { timeout: 15000 })
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))),
      )
      const ms = performance.now() - start
      assert.equal(await app.evaluate(() => process.arch), process.arch)
      console.log(JSON.stringify({ round, variant, ms }))
      if (round) samples[variant].push(ms)
    } finally {
      await app.close()
    }
  }
}
if (rounds === 10) {
  const [before, after] = samples.map((values) => {
    values.sort((a, b) => a - b)
    return (values[4] + values[5]) / 2
  })
  console.log(JSON.stringify({ before, after, changePercent: (after / before - 1) * 100 }))
  assert.ok(after <= before * 1.1, 'Startup median increased by more than 10%')
}
