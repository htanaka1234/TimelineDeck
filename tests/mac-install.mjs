import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { macBundle, macBinary } from './executable.mjs'

// Model replacing a dragged .app, not an in-place merge or a system install.
// Only operate in the private temporary directory created below.
export async function installMacPreview(root) {
  assert.equal(process.platform, 'darwin')
  const applications = await mkdtemp(path.join(root, 'テスト Applications '))
  const target = path.join(applications, 'TimelineDeck.app')
  const previous = path.join(applications, 'previous.app')
  const asar = path.join('Contents', 'Resources', 'app.asar')
  const install = async () => {
    execFileSync('ditto', [macBundle, target])
    execFileSync('codesign', ['--verify', '--deep', '--strict', target])
    assert.ok((await readFile(path.join(target, asar))).equals(await readFile(path.join(macBundle, asar))))
  }
  await install()
  return {
    executablePath: path.join(target, macBinary),
    async replace() {
      await writeFile(path.join(target, 'obsolete'), 'old build marker')
      await rename(target, previous)
      await install()
      assert.equal((await readdir(target)).includes('obsolete'), false)
      assert.equal(await readFile(path.join(previous, 'obsolete'), 'utf8'), 'old build marker')
      await rm(previous, { recursive: true })
    },
    async remove() {
      await rm(target, { recursive: true })
      assert.deepEqual(await readdir(applications), [])
    },
  }
}
