import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { brotliCompress, constants } from 'node:zlib'
import { promisify } from 'node:util'

const compress = promisify(brotliCompress)
export const cdn = 'https://abs.twimg.com/responsive-web/client-web/'
// Files outside the bundle directory that the SPA loads by a fixed address.
const extras = ['emoji/v2/svg/26a0.svg', 'favicons/twitter.3.ico', 'sticky/animations/like.4.json']
export const snapshotDir = resolve(import.meta.dirname, '../../.test-spa')

// webpack's t.u maps a chunk ID to its file: ({id:"name"}[e]||e)+"."+({id:"hash"})[e]+"a.js"
export function chunkFiles(page) {
  const map = page.match(/\.u=e=>\(\(\{([^}]*)\}\)\[e\]\|\|e\)\+"\."\+\(\{([^}]*)\}\)\[e\]\+"([^"]*)"/)
  if (!map) throw Error('Unknown webpack runtime. X may have changed its build.')
  const read = (text) => new Map([...text.matchAll(/(\d+):"([^"]*)"/g)].map(([, id, value]) => [id, value]))
  const names = read(map[1])
  return [...read(map[2])].map(([id, hash]) => `${names.get(id) ?? id}.${hash}${map[3]}`)
}

export async function readSnapshot(dir = snapshotDir) {
  const shell = JSON.parse(
    await readFile(join(dir, 'x-shell.json'), 'utf8').catch(() => {
      throw Error('Missing snapshot. Run node tests/spa/snapshot.mjs <x-shell.json> first.')
    }),
  )
  if (shell.format !== 1) throw Error('Unsupported snapshot format')
  const files = JSON.parse(await readFile(join(dir, 'files.json'), 'utf8'))
  return { shell, files, dir }
}

async function run(source) {
  if (!source) throw Error('Pass the x-shell.json saved by tests/spa/capture-shell.js')
  const text = await readFile(source, 'utf8')
  const { format, page } = JSON.parse(text)
  if (format !== 1) throw Error('Unsupported snapshot format')
  const language = page.match(/i18n\/([\w-]+)\.\w+\.js/)[1]
  const spoken = [language, 'emoji-' + language]
  const wanted = new Set(
    chunkFiles(page).filter(
      (name) => !name.startsWith('i18n/') || spoken.some((part) => name.startsWith(`i18n/${part}.`)),
    ),
  )
  for (const [, name] of page.matchAll(/responsive-web\/client-web\/([^"'\s)<]+)/g)) wanted.add(name)
  for (const name of extras) wanted.add('../../' + name)
  const files = {}
  const missing = []
  let bytes = 0
  const queue = [...wanted]
  async function next() {
    for (let name; (name = queue.pop());) {
      const path =
        'files/' +
        name.replaceAll('../', '').replaceAll('~', '-').slice(0, 80) +
        '.' +
        Buffer.from(name).toString('hex').slice(-16)
      const url = new URL(name, cdn).href
      const response = await fetch(url)
      if (!response.ok) {
        missing.push(name + ' ' + response.status)
        continue
      }
      let body = Buffer.from(await response.arrayBuffer())
      bytes += body.length
      const type = response.headers.get('content-type')
      const encoded = /javascript|css|json|svg/.test(type)
      if (encoded) body = await compress(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
      await mkdir(dirname(join(snapshotDir, path)), { recursive: true })
      await writeFile(join(snapshotDir, path), body)
      files[url] = { path, type, encoding: encoded ? 'br' : undefined }
    }
  }
  await Promise.all(Array.from({ length: 8 }, next))
  await writeFile(join(snapshotDir, 'x-shell.json'), text)
  await writeFile(join(snapshotDir, 'files.json'), JSON.stringify(files, null, 1))
  console.log(`Saved ${Object.keys(files).length} files (${Math.round(bytes / 1048576)} MiB) to ${snapshotDir}`)
  if (missing.length) console.log('Not available from the CDN:\n' + missing.join('\n'))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run(process.argv[2])
