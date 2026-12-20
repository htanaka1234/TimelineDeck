import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

// Keep the native workflow steps visible in Actions, but fail the unit gate if
// a new packaged scenario is added to only one of the two operating systems.
test('Windows, macOS and the local Mac command run the same packaged scenarios', () => {
  const workflow = (name) => readFileSync('.github/workflows/' + name + '.yml', 'utf8')
  const suites = (source) =>
    [...source.matchAll(/node tests\/([\w-]+)\.mjs --packaged\b/g)].map((m) => m[1]).sort()
  const [windows, arm64] = workflow('ci').split(/^  windows-arm64:/m)
  const armSuites = suites(arm64)
  assert.ok(armSuites.includes('scaling') && armSuites.includes('views'))
  const mac = workflow('macos')
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  const expected = suites(windows)
  assert.ok(expected.includes('scaling') && expected.includes('multiwindow') && expected.includes('views'))
  assert.deepEqual(suites(mac), expected)
  assert.deepEqual(suites(scripts['test:mac']), expected)
  for (const source of [windows, mac, scripts['test:mac']]) assert.match(source, /npm run test:freeze\b/)
  for (const source of [mac, scripts['test:mac']]) {
    assert.match(source, /node tests\/storage\.mjs --mac-install/)
    assert.match(source, /node tests\/mac-archive\.mjs/)
    assert.match(source, /npm run test:mac:occlusion\b/)
  }
  assert.doesNotMatch(mac, /-intel|\bx64\b/)
  assert.match(mac, /out\/TimelineDeck-macos-arm64\.zip\*/)
})
