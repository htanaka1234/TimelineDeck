import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { windowsTarget } from './executable.mjs'

test('packaged Windows tests select the requested executable and ZIP directory', () => {
  for (const arch of ['x64', 'arm64']) {
    const target = windowsTarget(['--packaged', '--arch=' + arch])
    const bundle = path.resolve('out', 'TimelineDeck-win32-' + arch)
    assert.equal(target.bundle, bundle)
    assert.equal(target.executable, path.join(bundle, 'TimelineDeck.exe'))
  }
})

test('invalid Windows targets cannot fall back to the host executable', () => {
  for (const arch of ['ia32', '', '../x64']) {
    assert.throws(() => windowsTarget(['--packaged', '--arch=' + arch]), RangeError)
  }
})
