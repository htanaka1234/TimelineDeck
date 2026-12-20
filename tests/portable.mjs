import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, open, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { unpackPortable } from '@timelinedeck/platform/archive'
import { windowsTarget } from './executable.mjs'

const { arch, bundle: src, launch } = windowsTarget()
const name = path.basename(src)
const zip = await readFile(src + '.zip')
const checksum = 'sha256:' + createHash('sha256').update(zip).digest('hex')
assert.equal((await readFile(src + '.zip.sha256', 'utf8')).trim(), checksum.slice(7) + '  ' + name + '.zip')
const dir = await mkdtemp(path.resolve('.test-portable-'))
const root = await unpackPortable(zip, checksum, dir)
assert.equal(root, path.join(dir, name))
for (const file of ['TimelineDeck.exe', 'resources/window.dll', 'resources/koffi.node']) {
  const binary = await open(path.join(root, file))
  try {
    const header = Buffer.alloc(64)
    assert.equal((await binary.read(header)).bytesRead, 64, file)
    assert.equal(header.toString('ascii', 0, 2), 'MZ', file)
    const pe = header.readUInt32LE(0x3c)
    assert.equal((await binary.read(header, 0, 6, pe)).bytesRead, 6, file)
    assert.equal(header.readUInt32LE(0), 0x4550, file)
    assert.equal(header.readUInt16LE(4), arch === 'arm64' ? 0xaa64 : 0x8664, file)
  } finally {
    await binary.close()
  }
}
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
if (launch) {
  execFileSync(process.execPath, ['tests/storage.mjs', path.join(root, 'TimelineDeck.exe'), arch], {
    stdio: 'inherit',
  })
}
