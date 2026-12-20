import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

test('Linux --packaged requires an executable distribution', { skip: process.platform !== 'linux' }, (t) => {
  const cwd = mkdtempSync(path.join(os.tmpdir(), 'timelinedeck-target-'))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const target = path.join(cwd, 'out', 'TimelineDeck-linux-x64', 'TimelineDeck')
  const script = new URL('./executable.mjs', import.meta.url)
  const resolve = () =>
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import { executablePath } from ${JSON.stringify(script)}; console.log(executablePath)`,
        '--',
        '--packaged',
      ],
      { cwd, encoding: 'utf8', stdio: 'pipe' },
    )
  assert.throws(resolve, /ENOENT/)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, '', { mode: 0o644 })
  assert.throws(resolve, /EACCES/)
  chmodSync(target, 0o755)
  assert.equal(resolve().trim(), target)
})
