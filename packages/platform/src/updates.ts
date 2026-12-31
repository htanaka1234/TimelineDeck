import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

interface Release {
  tag_name: string
  draft: boolean
  prerelease: boolean
  assets: { name: string; browser_download_url: string; digest: string; size: number }[]
}

function parts(version: string) {
  const match = /^(\d+\.\d+\.\d+)(?:-(alpha|beta)\.(\d+(?:\.\d+){0,2}))?$/.exec(version)
  if (!match || /(?:^|\.)0\d/.test(version)) return
  const [, core, channel, suffix] = match
  const rank = channel === 'alpha' ? 0 : channel === 'beta' ? 1 : 2
  const numbers = [...core.split('.').map(Number), rank, ...(suffix ? suffix.split('.').map(Number) : [])]
  if (numbers.every((n) => n <= 2147483647)) return numbers
}

function newer(a: number[], b: number[]) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) continue
    return (a[i] ?? -1) > (b[i] ?? -1)
  }
  return false
}

export function windowsAsset(
  repo: string,
  current: string,
  arch: string,
  installed: boolean,
  releases: Release[],
) {
  const previous = parts(current)
  if (!previous || !Array.isArray(releases)) throw Error('Invalid release metadata')
  let best = previous
  let selected: { tag: string; file: Release['assets'][number] } | undefined
  let missing = false
  for (const { tag_name: tag, draft, prerelease, assets } of releases) {
    if (draft || !tag.startsWith('v')) continue
    const version = tag.slice(1)
    const next = parts(version)
    if (!next || next[3] < previous[3] || (previous[3] === 2 && prerelease) || !newer(next, best)) continue
    const name = installed ? `TimelineDeck-Setup-${version}-${arch}.exe` : `TimelineDeck-win32-${arch}.zip`
    const file = assets.find((asset) => asset.name === name)
    if (!file) {
      missing = true
      continue
    }
    best = next
    selected = { tag, file }
  }
  if (!selected) {
    if (missing) throw Error('Missing update asset')
    return null
  }
  const { tag, file } = selected
  const url = `https://github.com/${repo}/releases/download/${tag}/${file.name}`
  const { size, digest } = file
  if (
    file.browser_download_url !== url ||
    !/^sha256:[a-f0-9]{64}$/.test(digest) ||
    !Number.isSafeInteger(size) ||
    size <= 0 ||
    size > 256 * 1024 ** 2
  )
    throw Error('Invalid update asset')
  return { tag, url, digest, size }
}

type Asset = NonNullable<ReturnType<typeof windowsAsset>>

export async function verifyInstaller(file: string, digest: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if ('sha256:' + hash.digest('hex') !== digest) throw Error('Installer checksum mismatch')
}

// Slow connections may take as long as they need. Give up only when no data arrives.
export async function downloadUpdate(asset: Asset, file: string, stallLimit = 60_000) {
  const controller = new AbortController()
  const stall = setTimeout(() => controller.abort(Error('Update download stalled')), stallLimit)
  try {
    await receiveUpdate(asset, file, controller.signal, () => stall.refresh())
  } finally {
    clearTimeout(stall)
  }
}

async function receiveUpdate(asset: Asset, file: string, signal: AbortSignal, received: () => void) {
  let response = await fetch(asset.url, { signal, redirect: 'manual' })
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    await response.body?.cancel()
    const url = new URL(response.headers.get('location') || '')
    if (url.origin !== 'https://release-assets.githubusercontent.com' || url.username || url.password)
      throw Error('Invalid update redirect')
    response = await fetch(url, { signal, redirect: 'error' })
  }
  const body = response.body
  if (response.status !== 200 || !body) throw Error('Update download failed')
  const hash = createHash('sha256')
  let remaining = asset.size
  await pipeline(
    async function* () {
      for await (const chunk of body) {
        received()
        remaining -= chunk.length
        if (remaining < 0) throw Error('Update too large')
        hash.update(chunk)
        yield chunk
      }
    },
    createWriteStream(file, { flags: 'wx' }),
  )
  if (remaining || 'sha256:' + hash.digest('hex') !== asset.digest) throw Error('Update checksum mismatch')
}
