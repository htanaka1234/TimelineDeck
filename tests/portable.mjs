import { strict as assert } from 'node:assert'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { unpackPortable } from '@timelinedeck/platform/archive'
const name = 'TimelineDeck-win32-x64'
const src = path.resolve('out', name)
const zip = await readFile(src + '.zip')
const checksum = 'sha256:' + createHash('sha256').update(zip).digest('hex')
assert.equal((await readFile(src + '.zip.sha256', 'utf8')).trim(), checksum.slice(7) + '  ' + name + '.zip')
const dir = await mkdtemp(path.resolve('.test-portable-'))
const root = await unpackPortable(zip, checksum, dir)
async function hash(file) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(file)) hash.update(bytes)
  return hash.digest('hex')
}
const files = await readdir(src, { recursive: true, withFileTypes: true })
let verified = 0
for (const entry of files.filter((e) => e.isFile())) {
  const file = path.join(entry.parentPath, entry.name)
  assert.equal(await hash(file), await hash(path.join(root, path.relative(src, file))), file)
  verified++
}
console.log('Verified', verified, 'files', checksum, root)
