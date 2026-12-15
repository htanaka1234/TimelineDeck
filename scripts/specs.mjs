import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'

const host = process.argv[2]
const hosts = ['Electron', 'WebView2']
if (host && !hosts.includes(host)) throw Error('Expected Electron or WebView2')

const catalog = 'docs/specs/README.md'
const file = new URL('../' + catalog, import.meta.url)
const base = process.env.SPEC_BASE_SHA
const previous = new Map()
if (base) {
  if (!/^[a-f0-9]{40}$/.test(base)) throw Error('SPEC_BASE_SHA must be a full Git commit SHA')
  const git = (...args) => execFileSync('git', args, { cwd: new URL('../', import.meta.url), encoding: 'utf8' })
  if (git('ls-tree', base, '--', catalog)) {
    const old = git('show', base + ':' + catalog)
    for (const [, id, revision] of old.matchAll(/^\s*\|\s*([A-Z]+-\d+)\s*\|\s*(\d+)\s*\|/gm)) {
      previous.set(id, BigInt(revision))
    }
  }
}

const manual = readFileSync(new URL('manual.md', file), 'utf8')
const procedures = new Set()
for (const section of manual.split(/^## /m).slice(1)) {
  const [id, ...body] = section.split(/\r?\n/)
  if (procedures.has(id) || !body.join('').trim()) {
    throw Error(`docs/specs/manual.md: provide one nonempty procedure for ${id}`)
  }
  procedures.add(id)
}
const ids = new Set()
const pending = []
const version = /^[1-9]\d*$/
const header = '| ID | 仕様 | 前提と操作 | 期待結果 | Electron | WebView2 | 確認 |'

const lines = readFileSync(file, 'utf8').split(/\r?\n/)
let inTable = false
for (const [index, raw] of lines.entries()) {
  const line = raw.trim()
  const check = (ok, message) => {
    if (!ok) throw Error(`${catalog}:${index + 1} ${message}`)
  }
  for (const [, link] of line.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
    if (/^https?:\/\//.test(link)) continue
    check(!/^(?:[\\/]|\w+:)/.test(link), `Expected a relative link: ${link}`)
    check(statSync(new URL(link, file), { throwIfNoEntry: false })?.isFile(), `Missing file: ${link}`)
  }
  if (!line.startsWith('|')) {
    inTable = false
    check(!/^[A-Z]+-\d+\s*\|/.test(line), 'Expected a leading pipe')
    continue
  }
  if (line === header) {
    check(
      /^\|(?:\s*:?-+:?\s*\|){7}$/.test(lines[index + 1]?.trim()),
      'Add a seven-column separator below the header',
    )
    inTable = true
    continue
  }
  check(inTable, `Start the table with ${header}`)
  if (lines[index - 1].trim() === header) continue
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((s) => s.trim())
  check(
    line.endsWith('|') && cells.length === 7 && cells.every(Boolean),
    'Use seven nonempty cells and &#124; for literal pipes',
  )
  const [id, spec, action, result, electron, webview, evidence] = cells
  check(/^[A-Z]+-\d{2,}$/.test(id) && !ids.has(id), `Invalid or duplicate ID: ${id}`)
  ids.add(id)
  check(version.test(spec), `Invalid specification revision: ${spec}`)
  if (base) {
    const prior = previous.get(id)
    if (prior === undefined) check(spec === '1', `Start ${id} at revision 1`)
    else check(BigInt(spec) === prior || BigInt(spec) === prior + 1n, `Use ${prior} or ${prior + 1n} for ${id}`)
    previous.delete(id)
  }
  const revisions = { Electron: electron, WebView2: webview }
  const procedure = `[手動](manual.md#${id.toLowerCase()})`
  const hasManual = evidence.includes(procedure)
  if (evidence.includes('manual.md')) {
    check(
      hasManual && !evidence.replace(procedure, '').includes('manual.md'),
      `Use only ${procedure} for manual evidence`,
    )
    check(procedures.has(id), `Add a ## ${id} procedure in manual.md`)
  }
  for (const [name, revision] of Object.entries(revisions)) {
    check(
      revision === '未実装' ||
        (hasManual && revision === '確認待ち') ||
        (version.test(revision) && BigInt(revision) <= BigInt(spec)),
      `Invalid ${name} revision: ${revision}`,
    )
  }
  check(
    hasManual || /\[[^\]]+\]\(\.\.\/\.\.\/tests\/[\w.-]+\.[cm]js\)/.test(evidence),
    `Link a .mjs or .cjs file directly under ../../tests/ or use ${procedure}`,
  )
  if (host && revisions[host] !== spec) pending.push(`${id} (${revisions[host]} → ${spec}) ${action} ${result}`)
}

if (previous.size)
  throw Error(`Keep retired IDs and describe their new behavior: ${[...previous.keys()].join(', ')}`)
if (!ids.size) throw Error('No specifications found')
console.log(`共通仕様 ${ids.size} 件`)
if (host) {
  console.log(`${host} の未対応または確認待ち ${pending.length} 件`)
  for (const item of pending) console.log(item)
}
