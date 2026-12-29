import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { brotliCompressSync } from 'node:zlib'
import { cdn, fetchSnapshot, importSnapshot, readSnapshot, snapshotChanges } from './spa/snapshot.mjs'

const shell = {
  format: 1,
  capturedAt: '2026-12-01',
  meta: { sha: 'abc', env: 'prod' },
  state: { session: { id: '<string>' }, featureSwitch: { defaultConfig: { test: { value: false } } } },
  page:
    '<script>/*STATE*/</script><script>t.u=e=>(({9e3:"i18n/emoji-ja"})[e]||e)+"."+({9000:"aa",3:"bb"})[e]+"a.js"</script>' +
    ['main', 'vendor', 'i18n/ja'].map((name) => '<script src="' + cdn + name + '.123.js"></script>').join(''),
}

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'spa-snapshot-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

function fixture(url, { redirect }) {
  assert.equal(redirect, 'error')
  const body = {
    js: ['application/javascript', 'void 0'],
    ico: ['image/x-icon', '\x00\x00\x01\x00'],
    svg: ['image/svg+xml', '<svg/>'],
    json: ['application/json', '{}'],
  }
  const [type, data] = body[url.split('.').at(-1)]
  return new Response(data, { headers: { 'content-type': type } })
}

test('snapshot identity ignores capture time and key order but tracks flags independently of SHA', async (t) => {
  const root = await temporary(t)
  const first = await fetchSnapshot(shell, root, fixture)
  assert.ok(first.files[cdn + 'i18n/emoji-ja.aaa.js'])
  const repeat = await fetchSnapshot(
    { ...shell, capturedAt: 'later', meta: { env: 'prod', sha: 'abc' } },
    root,
    fixture,
  )
  assert.equal(first.id, repeat.id)
  const changed = structuredClone(shell)
  changed.state.featureSwitch.defaultConfig.test.value = true
  const second = await fetchSnapshot(changed, root, fixture)
  assert.notEqual(first.id, second.id)
  assert.deepEqual(snapshotChanges(first.manifest, second.manifest), ['flags'])
})

test('failed downloads never publish partial snapshots or replace earlier versions', async (t) => {
  const root = await temporary(t)
  const first = await fetchSnapshot(shell, root, fixture)
  const next = { ...shell, meta: { sha: 'def' } }
  for (const [fail, reason] of [
    [() => new Response(null, { status: 404 }), /404/],
    [
      () => {
        throw Error('interrupted')
      },
      /interrupted/,
    ],
    [() => new Response('<html>', { headers: { 'content-type': 'application/javascript' } }), SyntaxError],
  ]) {
    await assert.rejects(
      fetchSnapshot(next, root, (url, opts) => (url.endsWith('main.123.js') ? fail() : fixture(url, opts))),
      reason,
    )
    assert.deepEqual(await readdir(root), [first.id])
  }
  const second = await fetchSnapshot(next, root, fixture)
  assert.deepEqual(snapshotChanges((await readSnapshot(first.dir)).manifest, second.manifest), ['build'])
})

test('invalid origin, traversal and ambiguous state are rejected before download', async (t) => {
  const root = await temporary(t)
  const fetcher = t.mock.fn()
  for (const page of [
    shell.page.replace(cdn, 'https://example.org/responsive-web/client-web/'),
    shell.page.replace(cdn, cdn + '../'),
    shell.page + '/*STATE*/',
  ]) {
    await assert.rejects(fetchSnapshot({ ...shell, page }, root, fetcher))
  }
  assert.equal(fetcher.mock.callCount(), 0)
})

test('offline import verifies decoded bytes, missing assets and the manifest without modifying the source', async (t) => {
  const root = await temporary(t)
  const source = await fetchSnapshot(shell, root, fixture)
  const fetcher = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected network')
  })
  const copy = await importSnapshot(source.dir, join(root, 'copies'))
  assert.equal(source.id, copy.id)
  const path = join(copy.dir, copy.files[cdn + 'main.123.js'].path)
  await writeFile(path, brotliCompressSync('void 1'))
  await assert.rejects(readSnapshot(copy.dir), /integrity/)
  await rm(path)
  await assert.rejects(readSnapshot(copy.dir), { code: 'ENOENT' })
  await writeFile(path, brotliCompressSync('void 0'))
  await rm(join(copy.dir, 'manifest.json'))
  await assert.rejects(readSnapshot(copy.dir), /integrity/)
  assert.equal((await readSnapshot(source.dir)).id, source.id)
  assert.equal(fetcher.mock.callCount(), 0)
})
