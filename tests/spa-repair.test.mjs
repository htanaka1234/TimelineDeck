import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renameFor, reproduced, editsFor, applyChoices, repair } from './spa/repair.mjs'
const pass = { ok: true, results: [] }
const fail = { ok: false, results: [{ app: 'air', tile: 'search', step: 'refresh', error: 'missing-content' }] }
test('only repeated candidate failures qualify', () => {
  assert.ok(reproduced(pass, fail, structuredClone(fail)))
  for (const triple of [
    [fail, fail, fail],
    [pass, fail, pass],
    [pass, pass, fail],
  ])
    assert.ok(!reproduced(...triple))
  const error = structuredClone(fail)
  error.results[0].error = 'environment'
  assert.ok(!reproduced(pass, fail, error))
  assert.ok(!reproduced(pass, error, error))
})
test('ambiguous markers and active content cannot generate selectors', () => {
  const before = { home: ['tweetText', 'tweet'] }
  assert.deepEqual(renameFor(before, { home: ['postText', 'tweet'] }), ['tweetText', 'postText'])
  for (const home of [['tweetText'], ['postText', 'post'], ['tweet', 'tweetText'], ['post]{}', 'tweet']])
    assert.equal(renameFor(before, { home }), undefined)
})
test('the only writable change is a precomputed selector fallback in the affected app or shared code', () => {
  const line = "const text = '[data-testid=tweetText]'"
  const paths = [
    'apps/lite/guest.mjs',
    'apps/electron/src/guest.ts',
    'packages/guest/src/guest.ts',
    'tests/spa/verify.mjs',
    'packages/core/src/../a.ts',
  ]
  const files = Object.fromEntries(paths.map((p) => [p, line]))
  const edits = editsFor(files, ['tweetText', 'postText'], new Set(['air']))
  assert.deepEqual(
    edits.map((e) => e.path),
    [paths[0], paths[2]],
  )
  assert.deepEqual(applyChoices(files, edits, [0]), {
    [paths[0]]: "const text = ':is([data-testid=tweetText],[data-testid=postText])'",
  })
  for (const choice of [[], [2], ['0'], [{ path: 'tests/spa/verify.mjs' }]])
    assert.throws(() => applyChoices(files, edits, choice))
})

test(
  'isolated repairs stop after two rejected attempts and reject changes to tests',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const cwd = await mkdtemp(join(tmpdir(), 'spa repair-'))
    t.after(() => rm(cwd, { recursive: true, force: true, maxRetries: 5 }))
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' })
    git('init', '-q')
    await mkdir(join(cwd, 'scripts'))
    await mkdir(join(cwd, 'packages/guest/src'), { recursive: true })
    const file = 'packages/guest/src/guest.ts'
    const original = "const selector = '[data-testid=tweet]'"
    await writeFile(join(cwd, file), original)
    await writeFile(join(cwd, '.gitignore'), '.test-*/\n')
    await writeFile(
      join(cwd, 'scripts/spa-repair.ps1'),
      `param($Phase,$Tree,$Evidence,$Base,$Candidate,$BaseContract,$CandidateContract)
if ($Phase -eq 'Prepare') {
  '${JSON.stringify(pass)}' | Set-Content "$Evidence/before-base.json"
  '${JSON.stringify(fail)}' | Set-Content "$Evidence/before-candidate.json"
} else {
  if ($Candidate -eq 'reject') { exit 1 }
  if ($Candidate -eq 'tamper') { 'changed' | Set-Content "$Tree/scripts/spa-repair.ps1" }
  if ((Get-Content "$Tree/${file}") -notmatch 'post') { exit 1 }
}`,
    )
    git('add', '.')
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgSign=false',
      '-c',
      'core.hooksPath=disabled',
      'commit',
      '-qm',
      'fixture',
    )
    for (const [key, status, count] of [
      ['accept', 'review-ready', 1],
      ['reject', 'validation-failed', 2],
      ['tamper', 'repair-stopped', 1],
    ]) {
      const version = { snapshot: { dir: key }, contractFile: 'fixture' }
      const input = {
        root: join(cwd, '.test-spa/watch'),
        base: version,
        candidate: version,
        key,
        after: fail,
        rename: ['tweet', 'post'],
      }
      const select = t.mock.fn(async () => [0])
      const result = await repair(input, { cwd, select })
      assert.equal(result.status, status)
      assert.equal((await repair(input, { cwd, select })).status, 'already-attempted')
      assert.equal(select.mock.callCount(), count)
      assert.equal(await readFile(join(cwd, file), 'utf8'), original)
    }
  },
)
