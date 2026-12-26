import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { extract, fetchBytes } from './archive.ts'

// Compare each grant separately. Moving an optional permission to required
// changes access even when the combined list in the install dialog is identical.
type PermissionManifest = {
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
    world?: string
  }[]
  externally_connectable?: { matches?: string[]; ids?: string[]; accepts_tls_channel_id?: boolean }
}

export function permissionChanges(before: PermissionManifest, after: PermissionManifest, en: boolean) {
  const t = (ja: string, english: string) => (en ? english : ja)
  const unique = (items?: string[]) => [...new Set(items)].sort()
  function grants(m: PermissionManifest) {
    const entries = new Map<string, string>()
    function add(
      field: Exclude<keyof PermissionManifest, 'content_scripts' | 'externally_connectable'>,
      label: string,
    ) {
      for (const item of unique(m[field])) {
        const name = item === '<all_urls>' ? t('すべてのサイト', 'All sites') + ' (<all_urls>)' : item
        entries.set(JSON.stringify([field, item]), label + '　' + name)
      }
    }
    add('permissions', t('必須権限', 'Required permission'))
    add('optional_permissions', t('任意権限', 'Optional permission'))
    add('host_permissions', t('サイトへのアクセス（必須）', 'Required site access'))
    add('optional_host_permissions', t('サイトへのアクセス（任意）', 'Optional site access'))
    const { matches, ids } = m.externally_connectable ?? {}
    for (const site of unique(matches))
      entries.set(
        JSON.stringify(['externally_connectable', 'matches', site]),
        t('拡張機能に接続できるサイト', 'Site that can message the extension') + '　' + site,
      )
    // Without this key, Chrome lets every other extension connect.
    for (const id of unique(m.externally_connectable ? ids : ['*']))
      entries.set(
        JSON.stringify(['externally_connectable', 'ids', id]),
        t('接続できる拡張機能', 'Extension that can connect') + '　' + (id === '*' ? t('すべて', 'All') : id),
      )
    for (const script of m.content_scripts ?? []) {
      const lines: string[] = []
      const fields = [
        [t('除外サイト', 'Excluded sites'), unique(script.exclude_matches)],
        [t('対象パターン', 'Include globs'), unique(script.include_globs)],
        [t('除外パターン', 'Exclude globs'), unique(script.exclude_globs)],
      ] as const
      for (const [label, patterns] of fields) if (patterns.length) lines.push(label + '　' + patterns.join(', '))
      if (script.all_frames) lines.push(t('すべてのフレーム', 'All frames'))
      if (script.match_about_blank) lines.push(t('about:blank も対象', 'Include about:blank'))
      if (script.match_origin_as_fallback)
        lines.push(t('作成元が一致する関連フレームも対象', 'Include frames with matching initiator origins'))
      const main = script.world === 'MAIN'
      if (main) lines.push(t('ページ自身のスクリプトと同じ環境で実行', "Runs alongside the page's own scripts"))
      const restrictions = fields.map(([, patterns]) => patterns)
      for (const site of unique(script.matches)) {
        const key = JSON.stringify([
          'content_scripts',
          site,
          restrictions,
          !!script.all_frames,
          !!script.match_about_blank,
          !!script.match_origin_as_fallback,
          main,
        ])
        const target = t('スクリプト実行先', 'Script access') + '　' + site
        entries.set(key, [target, ...lines].join('\n    '))
      }
    }
    return entries
  }
  const old = grants(before)
  const next = grants(after)
  const sections: string[] = []
  function section(title: string, from: Map<string, string>, other: Map<string, string>) {
    const changes = [...from].filter(([key]) => !other.has(key)).map(([, value]) => '• ' + value)
    if (changes.length) sections.push([title, ...changes].join('\n'))
  }
  section(t('追加される権限', 'Added permissions'), next, old)
  section(t('削除される権限', 'Removed permissions'), old, next)
  return sections.join('\n\n')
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
