import { fromBuffer, type Entry } from 'yauzl'
import { createWriteStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

export function githubRepo(value: string) {
  return (
    value
      .trim()
      .match(/^https:\/\/github\.com\/([\w-]+\/[\w.-]+?)\/?$/i)?.[1]
      ?.replace(/\.git$/, '') || ''
  )
}
export function archiveData(data: Buffer) {
  if (data.toString('ascii', 0, 4) !== 'Cr24') return data
  const v = data.readUInt32LE(4)
  if (v === 3) return data.subarray(12 + data.readUInt32LE(8))
  if (v === 2) return data.subarray(16 + data.readUInt32LE(8) + data.readUInt32LE(12))
  throw Error('Unsupported CRX version')
}
export function safeFile(name: string) {
  const parts = name.replace(/\/$/, '').split('/')
  return parts.every(
    (p) => p && !/[. ]$|[\\:*?"<>|\u0000-\u001f]|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(p),
  )
}
export async function extract(data: Buffer, dir: string, application = false) {
  const roots: string[] = []
  await new Promise<void>((resolve, reject) => {
    fromBuffer(archiveData(data), { lazyEntries: true, strictFileNames: true }, (err, zip) => {
      if (err) return reject(err)
      let size = 0
      zip.on('error', reject)
      zip.on('end', resolve)
      zip.on('entry', (entry: Entry) => {
        async function write() {
          const name = entry.fileName
          size += entry.uncompressedSize
          if (
            !safeFile(name) ||
            zip.entryCount > 5000 ||
            size > (application ? 800 : 100) * 1024 * 1024 ||
            ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000
          )
            throw Error('Unsafe archive')
          if (name.endsWith('/')) return
          const dest = path.join(dir, name)
          await mkdir(path.dirname(dest), { recursive: true })
          const stream = await new Promise<NodeJS.ReadableStream>((res, rej) =>
            zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s))),
          )
          await pipeline(stream, createWriteStream(dest, { flags: 'wx' }))
          if (path.basename(dest) === (application ? portableExecutable : 'manifest.json'))
            roots.push(path.dirname(dest))
        }
        write().then(
          () => zip.readEntry(),
          (e) => {
            zip.close()
            reject(e)
          },
        )
      })
      zip.readEntry()
    })
  })
  const root = roots.sort((a, b) => a.length - b.length)[0]
  if (!root || (application && roots.length !== 1)) throw Error(application ? portableExecutable : 'manifest.json')
  return root
}
interface ReleaseAsset {
  name: string
  browser_download_url: string
  digest: string
}
export const portableExecutable = 'TimelineDeck.exe'
export function portableAsset(
  repo: string,
  current: string,
  arch: string,
  release: { tag_name: string; assets: ReleaseAsset[] },
) {
  const tag = release.tag_name
  if (!/^v?\d+\.\d+\.\d+$/.test(tag)) throw Error('Invalid release version')
  const [core, channel] = current.split('-')
  const previous = core.split('.').map(Number)
  const delta = tag
    .replace(/^v/, '')
    .split('.')
    .map((n, i) => Number(n) - previous[i])
    .find((n) => n !== 0)
  // A stable release supersedes an alpha with the same major, minor and patch.
  if (delta === undefined ? !channel : delta < 0) return null
  const name = 'TimelineDeck-win32-' + arch + '.zip'
  const url = 'https://github.com/' + repo + '/releases/download/' + tag + '/' + name
  const file = release.assets.find((a) => a.name === name && a.browser_download_url === url)
  if (!file || !/^sha256:[a-f0-9]{64}$/.test(file.digest)) throw Error('Missing ZIP or digest')
  return { url, tag, digest: file.digest }
}
export async function unpackPortable(zip: Buffer, digest: string, dir: string) {
  if ('sha256:' + createHash('sha256').update(zip).digest('hex') !== digest) throw Error('ZIP checksum mismatch')
  return extract(zip, dir, true)
}
export async function fetchBytes(url: string, max: number, redirect: 'follow' | 'error' = 'follow') {
  const response = await fetch(url, { redirect, signal: AbortSignal.timeout(60000) })
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > max)
    throw Error('HTTP ' + response.status)
  const reader = response.body.getReader()
  let size = 0
  const chunks = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return Buffer.concat(chunks)
    size += value.length
    if (size > max) {
      await reader.cancel()
      throw Error('File too large')
    }
    chunks.push(value)
  }
}
