// Explicit desktop check for a machine with Edge installed and Chrome as the HTTP default.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = randomUUID()
const dir = join(tmpdir(), 'TimelineDeck-Accounts-' + run)
const seen = new Map()
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  if (req.url === '/' + run) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<title>TimelineDeck Lite</title>Local browser test
      <script>fetch(location.pathname+'/'+location.hash.slice(1)).then(()=>window.close())</script>`)
    return
  }
  for (const handle of ['alice', 'bob']) {
    if (req.url !== '/' + run + '/' + handle) continue
    const ua = req.headers['user-agent'] ?? ''
    seen.set(handle, ua.includes('Edg/') ? 'Edge' : ua.includes('Chrome/') ? 'Chrome' : 'other')
    if (seen.size === 2) server.emit('complete')
  }
  res.writeHead(204).end()
})
await mkdir(dir)
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const complete = once(server, 'complete', { signal: AbortSignal.timeout(60000) })
  await Promise.all([
    complete,
    promisify(execFile)(process.argv[2], ['--verify-accounts', '--verify-browsers'], {
      env: { ...process.env, LITE_ACCOUNT_RUN: run, LITE_BROWSER_PORT: String(server.address().port) },
      timeout: 55000,
    }),
  ])
  console.log(Object.fromEntries(seen))
  assert.equal(seen.get('alice'), 'Chrome')
  assert.equal(seen.get('bob'), 'Edge')
} finally {
  server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
