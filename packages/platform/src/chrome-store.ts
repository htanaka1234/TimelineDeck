import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { extract, fetchBytes } from './archive.ts'

// Compare each grant separately. Moving an optional permission to required
// changes access even when the combined list in the install dialog is identical.
export function permissionScope(m: {
  permissions?: string[]
  optional_permissions?: string[]
  host_permissions?: string[]
  optional_host_permissions?: string[]
  content_scripts?: {
    matches: string[]
    exclude_matches?: string[]
    include_globs?: string[]
    exclude_globs?: string[]
    all_frames?: boolean
    match_about_blank?: boolean
    match_origin_as_fallback?: boolean
  }[]
}) {
  const unique = (items?: string[]) => [...new Set(items)].sort()
  const scripts = m.content_scripts?.map((s) =>
    JSON.stringify([
      unique(s.matches),
      unique(s.exclude_matches),
      unique(s.include_globs),
      unique(s.exclude_globs),
      !!s.all_frames,
      !!s.match_about_blank,
      !!s.match_origin_as_fallback,
    ]),
  )
  return JSON.stringify([
    unique(m.permissions),
    unique(m.optional_permissions),
    unique(m.host_permissions),
    unique(m.optional_host_permissions),
    unique(scripts),
  ])
}

// Chromium components/crx_file/crx_verifier.cc, kPublisherKeyHash (production).
const publisher = '61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf'

// CRX3 headers, proofs and SignedData contain length-delimited protobuf fields.
function fields(data: Buffer) {
  let offset = 0
  function integer() {
    let n = 0
    for (let shift = 0; shift <= 28 && offset < data.length; shift += 7) {
      const byte = data[offset++]
      n += (byte & 127) * 2 ** shift
      if (byte < 128) return n
    }
    throw Error('Invalid CRX3 integer')
  }
  const result = new Map<number, Buffer[]>()
  while (offset < data.length) {
    const tag = integer()
    const length = integer()
    if (tag % 8 !== 2 || offset + length > data.length) throw Error('Invalid CRX3 field')
    const key = Math.floor(tag / 8)
    const values = result.get(key) ?? []
    values.push(data.subarray(offset, offset + length))
    result.set(key, values)
    offset += length
  }
  return result
}

function one(message: Map<number, Buffer[]>, field: number) {
  const values = message.get(field)
  if (values?.length !== 1) throw Error('Invalid CRX3 header')
  return values[0]
}

export function verifyStoreCrx(data: Buffer, id: string) {
  if (data.length < 12 || data.toString('latin1', 0, 4) !== 'Cr24' || data.readUInt32LE(4) !== 3)
    throw Error('Expected CRX3')
  const end = 12 + data.readUInt32LE(8)
  if (end > 1024 * 1024 || end >= data.length) throw Error('Invalid CRX3 header length')
  const header = fields(data.subarray(12, end))
  const signed = one(header, 10000)
  const rawId = one(fields(signed), 1)
  const hex = rawId.toString('hex')
  if (rawId.length !== 16 || hex.replace(/./g, (n) => String.fromCharCode(97 + parseInt(n, 16))) !== id)
    throw Error('Chrome Web Store ID mismatch')
  const size = Buffer.alloc(4)
  size.writeUInt32LE(signed.length)
  const archive = data.subarray(end)
  const message = Buffer.concat([Buffer.from('CRX3 SignedData\0'), size, signed, archive])
  let store = false
  let developer = ''
  const proofs = [...(header.get(2) ?? []), ...(header.get(3) ?? [])]
  if (proofs.length > 16) throw Error('Too many CRX3 proofs')
  for (const proof of proofs) {
    const parts = fields(proof)
    const key = one(parts, 1)
    const hash = createHash('sha256').update(key).digest('hex')
    const publicKey = createPublicKey({ key, format: 'der', type: 'spki' })
    if (!verify('sha256', message, publicKey, one(parts, 2))) throw Error('Invalid CRX3 signature')
    if (hash === publisher) store = true
    else if (hash.startsWith(hex)) developer = key.toString('base64')
  }
  if (!store || !developer) throw Error('Missing Chrome Web Store or developer signature')
  return { archive, developer }
}

export async function unpackStore(id: string, dir: string, chrome: string) {
  if (!/^[a-p]{32}$/.test(id)) throw Error('Invalid Chrome Web Store ID')
  const query = new URLSearchParams({
    response: 'redirect',
    prodversion: chrome,
    acceptformat: 'crx3',
    x: 'id=' + id + '&installsource=ondemand&uc',
  })
  const data = await fetchBytes('https://clients2.google.com/service/update2/crx?' + query, 48 * 1024 * 1024)
  const { archive, developer } = verifyStoreCrx(data, id)
  if ((await extract(archive, dir)) !== dir) throw Error('Missing root manifest.json')
  const file = path.join(dir, 'manifest.json')
  const manifest = JSON.parse(await readFile(file, 'utf8'))
  if (manifest.key && manifest.key !== developer) throw Error('Chrome Web Store key mismatch')
  manifest.key = developer
  await writeFile(file, JSON.stringify(manifest))
  await rm(path.join(dir, '_metadata'), { recursive: true, force: true })
}
