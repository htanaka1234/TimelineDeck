import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util'
import { brotliDecompressSync } from 'node:zlib'
import { assess, checkBrowser, contractFor } from './contract.mjs'
import { repair, renameFor } from './repair.mjs'
import { cdn, fetchSnapshot, readSnapshot, snapshotChanges, snapshotDir } from './snapshot.mjs'

const run = promisify(execFile)
const root = join(snapshotDir, 'watch')
const json = async (file) => JSON.parse(await readFile(file, 'utf8'))
async function save(file, value) {
  const temp = file + '.' + randomUUID()
  await writeFile(temp, JSON.stringify(value, null, 2))
  await rename(temp, file)
}

export async function exclusive(task, port = 48753) {
  const lock = createServer((socket) => socket.destroy())
  try {
    lock.listen(port, '127.0.0.1')
    await once(lock, 'listening')
    return await task(lock.address().port)
  } finally {
    if (lock.listening) lock.close()
  }
}

export function cachedAssets(previous, request = fetch) {
  return async (url, options) => {
    const file = previous?.files[url]
    if (!file || !url.startsWith(cdn) || !/\.[\da-f]{5,}\./i.test(url)) {
      const headers = {}
      if (file?.etag) headers['if-none-match'] = file.etag
      else if (file?.modified) headers['if-modified-since'] = file.modified
      const response = await request(url, {
        ...options,
        headers,
        signal: AbortSignal.timeout(30000),
        cache: 'no-cache',
      })
      if (response.status !== 304 || !Object.keys(headers).length) return response
    }
    const bytes = await readFile(join(previous.dir, file.path))
    return new Response(file.encoding ? brotliDecompressSync(bytes) : bytes, {
      headers: {
        'content-type': file.type,
        ...(file.etag && { etag: file.etag }),
        ...(file.modified && { 'last-modified': file.modified }),
      },
    })
  }
}

export async function compare({ base, candidate, initialize, verify }) {
  if (candidate.observation.missing.length) return { status: 'incomplete', missing: candidate.observation.missing }
  if (!base) {
    if (!initialize) return { status: 'needs-baseline' }
    const initial = await verify(candidate)
    return { status: initial.ok ? 'initialized' : 'baseline-failed', initial }
  }
  const changes = snapshotChanges(base.snapshot.manifest, candidate.snapshot.manifest)
  for (const key of ['operations', 'dom'])
    if (!isDeepStrictEqual(base.observation[key], candidate.observation[key])) changes.push(key)
  if (!changes.length) {
    if (base.revision === candidate.revision) return { status: 'unchanged', changes }
    const current = await verify(candidate)
    return { status: current.ok ? 'passed' : 'baseline-failed', changes: ['revision'], current }
  }
  const before = await verify(base)
  if (!before.ok) return { status: 'baseline-failed', changes, before }
  const after = await verify(candidate)
  const status = changes.includes('operations') ? 'contract-review' : after.ok ? 'passed' : 'candidate-failed'
  return { status, changes, before, after }
}

export async function replay(version, air, cwd = process.cwd()) {
  const args = ['tests/spa/verify.mjs', '--electron=.', '--air=' + air, '--snapshot=' + version.snapshot.dir]
  if (version.contractFile) args.push('--contract=' + version.contractFile)
  let output
  try {
    output = (await run(process.execPath, args, { cwd, timeout: 1200000 })).stdout
  } catch (error) {
    if (error.code !== 1 || !error.stdout) throw error
    output = error.stdout
  }
  const report = JSON.parse(output)
  if (!Array.isArray(report.results) || typeof report.ok !== 'boolean' || !report.results.length)
    throw Error('invalid replay')
  return report
}

export async function watch(options) {
  const stateFile = join(root, 'baseline.json')
  let state
  try {
    state = await json(stateFile)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const load = async (id) => {
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error('invalid baseline')
    return readSnapshot(join(root, 'versions', id))
  }
  if (state && !/^[a-f0-9]{64}$/.test(state.key)) throw Error('Invalid observation key')
  const base = state && { ...state, snapshot: await load(state.id) }
  const { capture } = await import('./capture.mjs')
  const { shell, observation } = await capture()
  if (observation.missing.length) return { status: 'incomplete', missing: observation.missing }
  const snapshot = await fetchSnapshot(shell, undefined, cachedAssets(base?.snapshot))
  const candidate = { snapshot, observation, revision: options.revision }
  const key = createHash('sha256')
    .update(
      JSON.stringify({ id: snapshot.id, observation }, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
          : v,
      ),
    )
    .digest('hex')
  const contractFile = join(root, key + '.contract.json')
  const previous = base?.observation.operations
  const assessment = previous
    ? assess(previous, observation.operations)
    : { contract: contractFor(observation.operations) }
  await save(join(root, key + '.observation.json'), observation)
  if (!assessment.contract) return { status: 'unknown-contract', id: snapshot.id, key }
  await save(contractFile, assessment.contract)
  candidate.contractFile = contractFile
  if (base) {
    base.contractFile = join(root, state.key + '.contract.json')
    if (!isDeepStrictEqual(await json(base.contractFile), contractFor(previous)))
      throw Error('Invalid saved contract')
  }
  const air = resolve(options.air)
  const verify = (version) => replay(version, air)
  const result = await compare({ base, candidate, initialize: options.initialize, verify })
  if (result.status === 'contract-review') result.status = result.after.ok ? 'passed' : 'candidate-failed'
  if (result.status === 'candidate-failed') {
    const failures = result.after.results.filter((row) => row.error && row.error !== 'skipped')
    const tiles = failures.map((row) => row.tile)
    const oldMarkers = {}
    const newMarkers = {}
    if (
      !failures.length ||
      failures.some((row) => !['missing-request', 'missing-content', 'duplicate'].includes(row.error))
    )
      result.status = 'replay-failed'
    else if (!(await checkBrowser(snapshot, assessment.contract, tiles, undefined, newMarkers)))
      result.status = 'browser-failed'
    else if (options.repair) {
      const known = await checkBrowser(base.snapshot, contractFor(previous), tiles, undefined, oldMarkers)
      const rename = known && renameFor(oldMarkers, newMarkers)
      if (!rename) result.status = 'manual-review'
      else Object.assign(result, await repair({ root, base, candidate, key, after: result.after, rename }))
    }
  }
  if (['initialized', 'passed'].includes(result.status))
    await save(stateFile, { id: snapshot.id, observation, key, revision: options.revision })
  return { ...result, previous: state?.id, id: snapshot.id, key }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values } = parseArgs({
    options: {
      initialize: { type: 'boolean' },
      repair: { type: 'boolean' },
      air: { type: 'string', default: 'out/air-check/test/Air.exe' },
    },
  })
  await mkdir(root, { recursive: true })
  await exclusive(async () => {
    const at = new Date().toISOString()
    let result
    try {
      values.revision = (await run('git', ['rev-parse', '--verify', 'HEAD'])).stdout.trim()
      result = await watch(values)
    } catch (error) {
      result = {
        status: error.code === 'AUTH_REQUIRED' ? 'reauthentication-required' : 'run-failed',
        code: String(error.code ?? error.name).slice(0, 80),
      }
    }
    const report = { at, revision: values.revision, ...result }
    await save(join(root, at.replaceAll(':', '-') + '.json'), report)
    await save(join(root, 'latest.json'), report)
    console.log(result.status)
    if (!['unchanged', 'initialized', 'passed'].includes(result.status)) process.exitCode = 1
  }).catch((error) => {
    console.error(error.code === 'EADDRINUSE' ? 'already-running' : 'watch unavailable')
    process.exitCode = 2
  })
}
