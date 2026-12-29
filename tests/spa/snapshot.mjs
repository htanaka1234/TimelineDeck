import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Script } from 'node:vm'
import { brotliCompress, brotliDecompress, constants } from 'node:zlib'
import { promisify } from 'node:util'

const compress = promisify(brotliCompress)
const decompress = promisify(brotliDecompress)
export const cdn = 'https://abs.twimg.com/responsive-web/client-web/'
const extras = ['emoji/v2/svg/26a0.svg', 'favicons/twitter.3.ico', 'sticky/animations/like.4.json']
export const snapshotDir = resolve(import.meta.dirname, '../../.test-spa')
const versions = join(snapshotDir, 'watch', 'versions')
const current = join(snapshotDir, 'current.json')
const versionId = /^[a-f0-9]{64}$/

// webpack's t.u maps a chunk ID to its file. Numeric keys can use exponent notation.
export function chunkFiles(page) {
  const map = page.match(/\.u=e=>\(\(\{([^}]*)\}\)\[e\]\|\|e\)\+"\."\+\(\{([^}]*)\}\)\[e\]\+"(a?\.js)"/)
  if (!map) throw Error('Unknown webpack runtime. X may have changed its build.')
  const read = (text) =>
    new Map(
      text.split(',').map((entry) => {
        const match = entry.match(/^(\d+(?:e\d+)?):"([\w.~/-]+)"$/)
        if (!match) throw Error('Unknown webpack entry')
        return [Number(match[1]), match[2]]
      }),
    )
  const names = read(map[1])
  return [...read(map[2])].map(([id, hash]) => `${names.get(id) ?? id}.${hash}${map[3]}`)
}

function required(shell) {
  const { format, page, state, meta } = shell
  if (format !== 1 || !meta?.sha || !state?.featureSwitch?.defaultConfig || typeof page !== 'string')
    throw Error('Unsupported snapshot format')
  if (page.split('/*STATE*/').length !== 2 || !/<script\b[^>]*>\s*\/\*STATE\*\/\s*<\/script>/.test(page))
    throw Error('Invalid state marker')
  const names = new Set()
  for (const [, url, name] of page.matchAll(/["']([^"']*?responsive-web\/client-web\/([^"']*))["']/g)) {
    if (url !== cdn + name) throw Error('Unexpected CDN')
    if (name) names.add(name)
  }
  const scripts = [...page.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/g)].map(([, url]) => {
    if (!url.startsWith(cdn)) throw Error('Unexpected CDN')
    return url.slice(cdn.length)
  })
  const language = scripts
    .find((name) => /^i18n\/[\w-]+\.\w+\.js$/.test(name))
    ?.split('/')[1]
    .split('.')[0]
  if (
    !language ||
    !['main', 'vendor'].every((prefix) =>
      scripts.some((name) => name.startsWith(prefix + '.') && name.endsWith('.js')),
    )
  )
    throw Error('Missing entry scripts')
  for (const name of chunkFiles(page)) {
    if (
      !name.startsWith('i18n/') ||
      name.startsWith('i18n/' + language + '.') ||
      name.startsWith('i18n/emoji-' + language + '.')
    )
      names.add(name)
  }
  for (const name of names) {
    if (!/^(?:i18n\/)?[\w~-][\w.~-]*\.(?:js|css|png|svg|woff2)$/.test(name)) throw Error('Invalid CDN path')
  }
  const urls = [...names].map((name) => cdn + name).concat(extras.map((name) => new URL('/' + name, cdn).href))
  return { language, urls }
}

const hash = (data) => createHash('sha256').update(data).digest('hex')
const canonical = (value) =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(
          Object.keys(item)
            .sort()
            .map((key) => [key, item[key]]),
        )
      : item,
  )
const digest = (value) => hash(canonical(value))

export function snapshotChanges(before, after) {
  return Object.keys(after).filter((key) => canonical(before[key]) !== canonical(after[key]))
}

const formats = {
  js: /^(application|text)\/javascript$/,
  css: /^text\/css$/,
  json: /^application\/json$/,
  png: /^image\/png$/,
  ico: /^image\/(vnd.microsoft.icon|x-icon|png)$/,
  svg: /^image\/svg\+xml$/,
  woff2: /^(application\/font-woff|font\/woff2)$/,
}

async function inspectFile(dir, url, file) {
  if (!file || !/^files\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(file.path) || ![undefined, 'br'].includes(file.encoding))
    throw Error('Invalid file entry for ' + url)
  const ext = url.split('.').at(-1)
  if (!formats[ext].test(file.type?.split(';')[0])) throw Error('Invalid content type for ' + url)
  const stored = await readFile(join(dir, file.path))
  const body = file.encoding ? await decompress(stored) : stored
  if (!body.length) throw Error('Empty file ' + url)
  if (ext === 'js') new Script(body.toString(), { filename: url })
  if (ext === 'json') JSON.parse(body.toString())
  if (ext === 'svg' && !/<svg\b/.test(body.toString())) throw Error('Invalid SVG')
  if (ext === 'woff2' && body.toString('ascii', 0, 4) !== 'wOF2') throw Error('Invalid font')
  if (ext === 'png' || ext === 'ico') {
    const png = body.toString('hex', 0, 8) === '89504e470d0a1a0a'
    if (!png && !(ext === 'ico' && body.toString('hex', 0, 4) === '00000100')) throw Error('Invalid icon')
  }
  return { sha256: hash(body), type: file.type }
}

async function optionalJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

async function parallel(urls, task) {
  const queue = urls.values()
  let failure
  async function worker() {
    try {
      for (const url of queue) {
        if (failure) return
        await task(url)
      }
    } catch (error) {
      failure ??= error
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  if (failure) throw failure
}

async function inspect(dir) {
  const shell = await optionalJson(join(dir, 'x-shell.json'))
  if (!shell) throw Error('Missing snapshot. Run node tests/spa/snapshot.mjs <x-shell.json> first.')
  const { language, urls } = required(shell)
  const files = JSON.parse(await readFile(join(dir, 'files.json'), 'utf8'))
  if (Object.keys(files).length !== urls.length) throw Error('Incomplete or unexpected file list')
  const assets = {}
  await parallel(urls, async (url) => {
    assets[url] = await inspectFile(dir, url, files[url])
  })
  const { featureSwitch, ...state } = shell.state
  const manifest = {
    build: shell.meta,
    language,
    flags: digest(featureSwitch),
    state: digest(state),
    html: hash(shell.page.trim().replaceAll('\r\n', '\n')),
    assets,
  }
  return { shell, files, dir, manifest, id: digest(manifest) }
}

export async function readSnapshot(dir) {
  if (dir === undefined) {
    const id = await optionalJson(current)
    if (id !== undefined && !versionId.test(id)) throw Error('Invalid snapshot ID')
    dir = id ? join(versions, id) : snapshotDir
  }
  const result = await inspect(dir)
  const saved = await optionalJson(join(dir, 'manifest.json'))
  const name = basename(resolve(dir))
  if (
    (versionId.test(name) && (name !== result.id || !saved)) ||
    (saved !== undefined && digest(saved) !== result.id)
  )
    throw Error('Snapshot integrity check failed')
  return result
}

async function save(shell, root, load) {
  const { urls } = required(shell)
  await mkdir(root, { recursive: true })
  const stage = await mkdtemp(join(root, '.pending-'))
  try {
    await mkdir(join(stage, 'files'))
    const files = {}
    await parallel(urls, async (url) => {
      const { body, type, encoding, etag, modified } = await load(url)
      const path = 'files/' + hash(url)
      await writeFile(join(stage, path), body)
      files[url] = { path, type, encoding, etag, modified }
    })
    await writeFile(join(stage, 'x-shell.json'), JSON.stringify(shell))
    await writeFile(join(stage, 'files.json'), canonical(files))
    const result = await inspect(stage)
    await writeFile(join(stage, 'manifest.json'), canonical(result.manifest))
    const dir = join(root, result.id)
    try {
      await rename(stage, dir)
    } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(error.code)) throw error
      return readSnapshot(dir)
    }
    return { ...result, dir }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

export async function importSnapshot(source, root = versions) {
  const { shell, files } = await readSnapshot(source)
  return save(shell, root, async (url) => ({ ...files[url], body: await readFile(join(source, files[url].path)) }))
}

export async function fetchSnapshot(shell, root = versions, fetcher = fetch) {
  return save(shell, root, async (url) => {
    const response = await fetcher(url, { redirect: 'error' })
    if (response.status !== 200) throw Error(url + ' ' + response.status)
    const type = response.headers.get('content-type')
    let body = Buffer.from(await response.arrayBuffer())
    const encoding = /javascript|css|json|svg/.test(type) ? 'br' : undefined
    if (encoding) body = await compress(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
    return {
      body,
      type,
      encoding,
      etag: response.headers.get('etag') ?? undefined,
      modified: response.headers.get('last-modified') ?? undefined,
    }
  })
}

async function run(source) {
  if (!source) throw Error('Pass the x-shell.json saved by tests/spa/capture-shell.js')
  if (source.startsWith('--import=')) {
    console.log((await importSnapshot(source.slice(9))).dir)
    return
  }
  const result = await fetchSnapshot(JSON.parse(await readFile(source, 'utf8')))
  const temp = current + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(result.id))
  await rename(temp, current)
  console.log('Saved ' + Object.keys(result.files).length + ' files to ' + result.dir)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await run(process.argv[2])
