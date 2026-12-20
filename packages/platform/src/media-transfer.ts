import { mkdtemp, open, rm, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fetchBytes } from './archive.ts'
import { imageExtension, maxMediaBytes, mediaURL, type SaveResult } from '@timelinedeck/core/media'
import { chunkBytes } from '@timelinedeck/core/wire-media'
import { record } from '@timelinedeck/core/wire'

type Transfer = {
  id: string
  folder: string
  path: string
  file: FileHandle
  format: 'png' | 'mp4'
  size: number
  written: number
}

// Create a separate receiver per authorized document. Serialize writes, including
// cleanup on navigation. The host chooses the destination and consumes the
// temporary file before its save callback returns.
export function mediaReceiver(
  save: (path: string, format: 'png' | 'jpg' | 'webp' | 'mp4') => Promise<SaveResult>,
  idleMs = 30000,
) {
  let current: Transfer | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let queue = Promise.resolve()
  async function discard() {
    clearTimeout(timer)
    const transfer = current
    current = undefined
    if (!transfer) return
    try {
      await transfer.file.close()
    } finally {
      await rm(transfer.folder, { recursive: true, force: true })
    }
  }
  function arm(id: string) {
    clearTimeout(timer)
    timer = setTimeout(() => {
      void receive('media.abort', { id })
    }, idleMs)
    timer.unref()
  }
  async function handle(method: string, params: unknown) {
    if (closed || !record(params)) return 'error'
    if (method === 'media.url') {
      const url = mediaURL(params.format, params.url)
      if (current || !url) return 'error'
      const bytes = await fetchBytes(url, maxMediaBytes, 'error')
      if (!bytes.length || closed) return 'error'
      const format = params.format === 'mp4' ? 'mp4' : imageExtension(bytes)
      const folder = await mkdtemp(join(tmpdir(), 'deck-media-'))
      try {
        const path = join(folder, 'media.' + format)
        await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
        return closed ? 'error' : await save(path, format)
      } finally {
        await rm(folder, { recursive: true, force: true })
      }
    }
    if (method === 'media.begin') {
      const { size, format } = params
      if (
        current ||
        (format !== 'mp4' && format !== 'png') ||
        typeof size !== 'number' ||
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > maxMediaBytes
      )
        return 'error'
      const folder = await mkdtemp(join(tmpdir(), 'deck-media-'))
      const path = join(folder, 'media.' + format)
      const id = crypto.randomUUID()
      try {
        const file = await open(path, 'wx', 0o600)
        current = { id, folder, path, file, size, format, written: 0 }
      } catch (error) {
        await rm(folder, { recursive: true, force: true })
        throw error
      }
      arm(id)
      return { id, chunkBytes }
    }
    if (!current || params.id !== current.id) return 'error'
    const transfer = current
    if (
      method === 'media.chunk' &&
      params.offset === transfer.written &&
      typeof params.data === 'string' &&
      params.data.length <= 4 * Math.ceil(chunkBytes / 3)
    ) {
      const data = Buffer.from(params.data, 'base64')
      if (
        data.length &&
        data.toString('base64') === params.data &&
        transfer.written + data.length <= transfer.size
      ) {
        await transfer.file.writeFile(data)
        arm(transfer.id)
        transfer.written += data.length
        return transfer.written
      }
    }
    clearTimeout(timer)
    try {
      if (method === 'media.commit' && transfer.written === transfer.size) {
        await transfer.file.close()
        if (!closed) return await save(transfer.path, transfer.format)
      }
      return method === 'media.abort' ? 'cancel' : 'error'
    } finally {
      await discard()
    }
  }
  function receive(method: string, params: unknown) {
    const result = queue
      .then(() => handle(method, params))
      .catch(async () => {
        await discard()
        return 'error'
      })
    queue = result.then(() => {})
    return result
  }
  return {
    receive,
    close() {
      closed = true
      return queue.then(discard)
    },
  }
}
