import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { PNG } from 'pngjs'
import { makeWebTile } from '@timelinedeck/core/model'

const [, , lite, mode = '--web'] = process.argv
assert.ok(lite && ['--web', '--web-perf', '--web-add', '--web-store'].includes(mode))
const run = randomUUID().replaceAll('-', '')
const dir = join(tmpdir(), 'TD-' + run)
let requests = 0
const server = createServer((req, res) => {
  const color = req.url.slice(1)
  if (['example.txt', 'race.txt', 'script.js', 'cancel.txt', 'rename.txt'].includes(color)) {
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment; filename="' + color + '"',
      'Cache-Control': 'no-store',
    })
    return res.end('Web tile')
  }
  if (color === 'photo.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' })
    return res.end(
      '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="blue"/></svg>',
    )
  }
  if (!['red', 'blue'].includes(color)) return res.writeHead(404).end()
  requests++
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(`<!doctype html><meta charset="utf-8"><body style="background:${color}">${color.toUpperCase()}</body>`)
})
await mkdir(dir)
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/'
  const tiles = ['red', 'blue'].map((color) => makeWebTile(350, url + color, '', 0))
  const { stdout } = await promisify(execFile)(lite, ['--verify-accounts', mode], {
    env: { ...process.env, LITE_ACCOUNT_RUN: run, LITE_WEB_TILES: JSON.stringify(tiles) },
    timeout: 120000,
  })
  process.stdout.write(stdout)
  const rows = stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
  if (mode === '--web-store') {
    const downloads = join(dir, 'Downloads')
    const files = (await readdir(downloads)).filter((name) => name.endsWith('.png'))
    assert.ok(files.includes('image (1).png') && files.length === 3)
    assert.equal(await readFile(join(downloads, 'image.png'), 'utf8'), 'keep')
    const read = async (name) => PNG.sync.read(await readFile(join(downloads, name)))
    const image = await read('image (1).png')
    assert.deepEqual([image.width, image.height, ...image.data.subarray(0, 4)], [128, 128, 0, 0, 255, 255])
    const page = await read(files.find((name) => !name.startsWith('image')))
    assert.ok(page.height >= 4000)
    const bottom = (page.height - 10) * page.width * 4
    assert.deepEqual([...page.data.subarray(bottom, bottom + 4)], [0, 0, 255, 255])
  } else if (mode !== '--web') {
    const samples = rows.find((row) => row.type === 'web-perf').samples
    assert.equal(requests, 51)
    assert.equal(samples.length, 50)
    console.log({ p95: samples.sort((a, b) => a - b)[47], requests })
  } else {
    assert.ok(rows.some((row) => row.type === 'extensions' && row.compatible))
    assert.ok(rows.some((row) => row.type === 'extension-windows' && row.verified))
    assert.ok(rows.some((row) => row.type === 'addon-toolbar'))
    assert.ok(rows.some((row) => row.type === 'web-downloads' && row.verified))
    assert.deepEqual((await readdir(join(dir, 'Downloads'))).sort(), ['example (1).txt', 'example.txt'])
    assert.deepEqual((await readdir(join(dir, 'custom'))).sort(), [
      'approved.txt',
      'example.txt',
      'race (1).txt',
      'race.txt',
    ])
    assert.ok(rows.some((row) => row.type === 'web-verified'))
  }
} finally {
  server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
