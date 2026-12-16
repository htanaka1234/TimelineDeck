import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdtemp, readdir, readFile, readlink, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { macBundle, macBinary } from './executable.mjs'

assert.equal(process.platform, 'darwin')
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const file = path.resolve('out', 'TimelineDeck-macos-' + process.arch + '.zip')
const original = await mkdtemp(path.resolve('.test-mac-original-'))
const retained = path.join(original, 'TimelineDeck.app')
async function hash(file) {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}
async function manifest(root) {
  const result = {}
  for (const relative of (await readdir(root, { recursive: true })).sort()) {
    const entry = path.join(root, relative)
    const info = await lstat(entry)
    if (info.isSymbolicLink()) result[relative] = { link: await readlink(entry) }
    else if (info.isFile()) result[relative] = { hash: await hash(entry), executable: info.mode & 0o111 }
    else if (info.isDirectory()) result[relative] = 'directory'
    else throw Error('Unexpected bundle entry ' + relative)
  }
  return result
}
const cli = (command, ...args) => execFileSync(command, args, { encoding: 'utf8' }).trim()
cli('ditto', '-c', '-k', '--keepParent', macBundle, file)
await writeFile(file + '.sha256', (await hash(file)) + '  ' + path.basename(file) + '\n')
execFileSync('shasum', ['-a', '256', '-c', path.basename(file) + '.sha256'], { cwd: path.dirname(file) })
await rename(macBundle, retained)
cli('ditto', '-x', '-k', file, path.dirname(macBundle))
const manifestBefore = await manifest(retained)
assert.ok(manifestBefore['Contents/Resources/app.asar']?.hash)
assert.ok(manifestBefore[macBinary]?.executable)
const addon = 'Contents/Resources/mac-window.node'
assert.ok(manifestBefore[addon]?.hash)
assert.equal(cli('lipo', '-archs', path.join(macBundle, addon)), process.arch === 'x64' ? 'x86_64' : 'arm64')
assert.deepEqual(await manifest(macBundle), manifestBefore)
cli('codesign', '--verify', '--deep', '--strict', macBundle)
const plist = path.join(macBundle, 'Contents', 'Info.plist')
const read = (key) => cli('plutil', '-extract', key, 'raw', '-o', '-', plist)
assert.equal(read('CFBundleIdentifier'), 'io.github.htanaka1234.timelinedeck')
assert.equal(read('CFBundleExecutable'), 'TimelineDeck')
assert.equal(read('CFBundleShortVersionString'), version.split('-')[0])
assert.equal(read('CFBundleVersion'), version.split('-')[0])
assert.equal(cli('lipo', '-archs', path.join(macBundle, macBinary)), process.arch === 'x64' ? 'x86_64' : 'arm64')
console.log('Verified ZIP, signature, metadata, files, modes and symlinks:', Object.keys(manifestBefore).length)
await rm(original, { recursive: true })
