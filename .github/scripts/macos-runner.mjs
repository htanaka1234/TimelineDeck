// GitHub sometimes has no free macOS runner: a job then ends after about 15
// minutes without running a single step. Queue the same tests on every image,
// keep the first one that starts and tell "no runner" apart from "tests failed".
import { appendFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const workflow = 'macos.yml'
export const images = ['macos-26', 'macos-15']

// A job that never got a runner has no runner name, whatever its conclusion.
export function jobState(job) {
  if (!job) return 'waiting'
  if (job.status === 'completed') return job.runner_name ? job.conclusion : 'unavailable'
  return job.status === 'in_progress' && job.runner_name ? 'running' : 'waiting'
}

export function github({ repository, token, url = 'https://api.github.com', fetch = globalThis.fetch }) {
  return async (method, path, body) => {
    for (let attempt = 1; ; attempt++) {
      let status
      try {
        const res = await fetch(`${url}/repos/${repository}/actions/${path}`, {
          method,
          headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token },
          body: body && JSON.stringify(body),
        })
        if (res.ok) {
          const text = await res.text()
          return text ? JSON.parse(text) : undefined
        }
        status = res.status
        await res.body?.cancel()
      } catch (error) {
        if (method !== 'GET' || attempt === 5) throw error
      }
      // Never repeat a dispatch that might have been accepted.
      if (status && (method !== 'GET' || status < 500 || attempt === 5))
        throw Object.assign(Error(`${method} ${path}: HTTP ${status}`), { status })
      await delay(2000 * attempt)
    }
  }
}

export async function runOnFirstImage(api, { ref, inputs, signal, limit, log, poll = 15000 }) {
  const runs = new Map()
  const start = async (image) => {
    const { workflow_run_id: id } = await api('POST', `workflows/${workflow}/dispatches`, {
      ref,
      inputs: { ...inputs, runner: image },
      return_run_details: true,
    })
    runs.set(image, id)
    log(`${image}: queued as run ${id}`)
  }
  const job = async (id) => (await api('GET', `runs/${id}/jobs`)).jobs[0]
  // Remove runs that tested nothing, so they do not look like failed tests.
  const discard = async (image) => {
    const id = runs.get(image)
    runs.delete(image)
    try {
      await api('POST', `runs/${id}/cancel`).catch(() => {})
      for (let i = 0; i < 20; i++) {
        if ((await api('GET', `runs/${id}`)).status === 'completed') break
        await delay(poll / 5)
      }
      await api('DELETE', `runs/${id}`)
    } catch (error) {
      log(`${image}: could not remove run ${id}: ${error.message}`)
    }
  }
  const discardAll = () => Promise.all([...runs.keys()].map(discard))

  const deadline = Date.now() + limit
  try {
    for (const image of images) await start(image)
    let chosen
    while (!chosen) {
      await delay(poll, undefined, { signal })
      for (const [image, id] of [...runs]) {
        const state = jobState(await job(id))
        if (state === 'waiting') continue
        if (state !== 'unavailable') {
          chosen = image
          break
        }
        log(`${image}: no runner was available`)
        await discard(image)
        if (Date.now() < deadline) await start(image)
      }
      if (!chosen && (!runs.size || Date.now() >= deadline)) {
        await discardAll()
        return { result: 'unavailable' }
      }
    }
    log(`${chosen}: got a runner`)
    await Promise.all([...runs.keys()].filter((image) => image !== chosen).map(discard))
    const id = runs.get(chosen)
    for (;;) {
      const state = jobState(await job(id))
      if (state !== 'running') return { result: state, image: chosen, id }
      await delay(poll, undefined, { signal })
    }
  } catch (error) {
    // A newer push or a manual stop must not leave tests running.
    await discardAll()
    throw error
  }
}

async function main() {
  const { GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token, GITHUB_SERVER_URL: server } = process.env
  const stop = new AbortController()
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => stop.abort())
  const { result, image, id } = await runOnFirstImage(github({ repository, token }), {
    ref: process.env.HEAD_REF,
    inputs: { sha: process.env.TEST_SHA, base_sha: process.env.BASE_SHA },
    signal: stop.signal,
    limit: 45 * 60000,
    log: console.log,
  })
  const page = `${server}/${repository}/actions/runs/${id}`
  await appendFile(process.env.GITHUB_OUTPUT, `result=${result}\n`)
  await appendFile(
    process.env.GITHUB_STEP_SUMMARY,
    result === 'unavailable'
      ? 'macOS の runner を確保できず、試験していません。\n'
      : `${image}: ${result} ([結果](${page}))\n`,
  )
  if (result !== 'unavailable' && result !== 'success') {
    console.log(`::error::macOS tests: ${result} on ${image}. ${page}`)
    process.exitCode = 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main()
