import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rename } from 'node:fs/promises'
import path from 'node:path'
import { nativeLibraries } from '@timelinedeck/platform/native'
import { browserPath, Browsers } from '@timelinedeck/platform/browsers'

test('browser registrations supply only an executable, never registry arguments', () => {
  const file = 'C:\\Program Files\\Sample Browser\\sample.exe'
  assert.equal(browserPath('"' + file + '" --new-window "%1"'), file)
  assert.equal(browserPath(file + ' %1'), file)
  assert.equal(browserPath('"' + file + '.bak" "%1"'), undefined)
})

test(
  'only a locally selected browser can be restored by its settings ID',
  { skip: process.platform !== 'win32' },
  async () => {
    const dir = await mkdtemp(path.resolve('.test-browser-'))
    const file = path.join(dir, 'テスト Browser.exe')
    await writeFile(file, 'test fixture')
    const resources = nativeLibraries(process.cwd())
    const list = new Browsers(dir, resources)
    assert.equal(list.resolve(file), undefined)
    assert.equal(list.select(file + ' --new-window'), undefined)
    const id = list.select(file)
    assert.ok(id && !id.includes(dir))
    const restored = new Browsers(dir, resources)
    assert.equal(restored.resolve(id).path, file)
    assert.deepEqual(restored.resolve(id).args, [])
    assert.equal(restored.resolve(file), undefined)
    await rename(file, file + '.old')
    assert.equal(restored.resolve(id), undefined)
  },
)
