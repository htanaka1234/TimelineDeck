import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import test from 'node:test'

test('Air watches network headers without retaining response bodies', () => {
  const fix = 'Use WatchNetwork in apps/lite/NetworkWait.cs to observe headers without buffering bodies'
  const calls = []
  const errors = []
  for (const file of globSync('apps/lite/**/*.cs', { exclude: ['apps/lite/bin/**', 'apps/lite/obj/**'] })) {
    const source = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    if (/\.\s*WebResourceResponseReceived\s*\+=/.test(source))
      errors.push(file + ': remove the WebResourceResponseReceived subscription')
    for (const match of source.matchAll(/"Network\.enable"/g)) {
      calls.push(file)
      // Read both raw and escaped C# literals. A second caller can reset the limits on an existing page.
      const args = source.slice(match.index + match[0].length)
      const literal = args.match(/^\s*,\s*(?:"""([\s\S]*?)"""|("(?:\\.|[^"\\])*"))\s*\)/)
      if (!literal) {
        errors.push(file + ': Network.enable needs explicit JSON limits')
        continue
      }
      const params = JSON.parse(literal[1] ?? JSON.parse(literal[2]))
      for (const key of ['maxTotalBufferSize', 'maxResourceBufferSize', 'maxPostDataSize'])
        if (params[key] !== 0) errors.push(file + ': set ' + key + ' to 0')
    }
  }
  if (calls.length !== 1)
    errors.push('Expected one Network.enable call, found ' + calls.length + ': ' + calls.join(', '))
  assert.deepEqual(errors, [], fix)
})
