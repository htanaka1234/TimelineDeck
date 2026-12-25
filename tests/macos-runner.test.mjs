import assert from 'node:assert/strict'
import { test } from 'node:test'
import { images, jobState, runOnFirstImage } from '../.github/scripts/macos-runner.mjs'

const queued = { status: 'queued', runner_name: '' }
const running = { status: 'in_progress', runner_name: 'mac' }
const done = (conclusion, runner_name = 'mac') => ({ status: 'completed', conclusion, runner_name })
const noRunner = done('cancelled', '')

// Each started run walks through its own list of states and stays on the last.
function fake(plans) {
  const runs = []
  const removed = []
  const api = async (method, path, body) => {
    if (path.endsWith('/dispatches')) {
      const image = body.inputs.runner
      runs.push({ image, states: [...(plans[image].shift() ?? [noRunner])], inputs: body.inputs })
      return { workflow_run_id: runs.length }
    }
    const [, id, action] = path.match(/^runs\/(\d+)\/?(\w*)$/)
    const run = runs[id - 1]
    if (method === 'DELETE') return void removed.push(run.image)
    if (action === 'cancel') return
    if (action === 'jobs') return { jobs: [run.states.length > 1 ? run.states.shift() : run.states[0]] }
    return { status: 'completed' }
  }
  const start = (options) =>
    runOnFirstImage(api, { ref: 'x', inputs: { sha: 's' }, limit: 200, poll: 1, log() {}, ...options })
  return { runs, removed, start }
}

test('A job without a runner is not a test failure', () => {
  assert.equal(jobState(noRunner), 'unavailable')
  assert.equal(jobState(done('failure', '')), 'unavailable')
  assert.equal(jobState(done('failure')), 'failure')
  assert.equal(jobState(undefined), 'waiting')
})

test('The first image with a runner is used and the other run is removed', async () => {
  const { runs, removed, start } = fake({
    'macos-26': [[queued]],
    'macos-15': [[queued, queued, running, running, done('success')]],
  })
  assert.deepEqual(await start(), { result: 'success', image: 'macos-15', id: 2 })
  assert.deepEqual(removed, ['macos-26'])
  assert.equal(runs[1].inputs.sha, 's')
})

test('Failed tests stay failed', async () => {
  const { start } = fake({ 'macos-26': [[running, done('failure')]], 'macos-15': [[queued]] })
  assert.equal((await start()).result, 'failure')
})

test('An image without a runner is queued again', async () => {
  const { removed, start } = fake({
    'macos-26': [[noRunner], [running, done('success')]],
    'macos-15': [[queued]],
  })
  assert.deepEqual(await start(), { result: 'success', image: 'macos-26', id: 3 })
  assert.deepEqual(removed, ['macos-26', 'macos-15'])
})

test('Without any runner the result is unavailable and nothing is left behind', async () => {
  const { runs, removed, start } = fake({ 'macos-26': [[queued]], 'macos-15': [[queued]] })
  assert.deepEqual(await start({ limit: 20 }), { result: 'unavailable' })
  assert.equal(removed.length, runs.length)
  assert.equal(runs.length, images.length)
})

test('Stopping removes the runs, also while tests are running', async () => {
  const stop = new AbortController()
  const { removed, start } = fake({ 'macos-26': [[running]], 'macos-15': [[queued]] })
  setTimeout(() => stop.abort(), 30)
  await assert.rejects(start({ signal: stop.signal }), { name: 'AbortError' })
  assert.deepEqual(removed.toSorted(), ['macos-15', 'macos-26'])
})
