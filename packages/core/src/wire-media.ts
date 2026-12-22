import { maxMediaBytes, mediaURL, type Media, type SaveResult } from './media.ts'
import { record, type Wire } from './wire.ts'

export const chunkBytes = 48 * 1024
const dialogTimeout = 300000

function result(value: unknown): SaveResult {
  return value === 'ok' || value === 'cancel' ? value : 'error'
}

function encode(bytes: Uint8Array): string {
  if ('toBase64' in bytes && typeof bytes.toBase64 === 'function') return bytes.toBase64()
  let binary = ''
  for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096))
  return btoa(binary)
}

export async function saveWireMedia(wire: Wire, media: Media): Promise<SaveResult> {
  let id: string | undefined
  try {
    if ('url' in media) {
      const url = mediaURL(media.format, media.url)
      if (!url) return 'error'
      return result(await wire.request('media.url', { format: media.format, url }, dialogTimeout))
    }
    const size = media.bytes.byteLength
    if (!size || size > maxMediaBytes) return 'error'
    const start = await wire.request('media.begin', { format: media.format, size })
    if (start === 'cancel') return 'cancel'
    if (!record(start) || typeof start.id !== 'string' || !start.id) return 'error'
    id = start.id
    const limit = start.chunkBytes
    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) throw Error('Invalid chunk size')
    const step = Math.min(chunkBytes, limit)
    for (let offset = 0; offset < size; offset += step) {
      const bytes = new Uint8Array(media.bytes, offset, Math.min(size - offset, step))
      const ack = await wire.request('media.chunk', { id, offset, data: encode(bytes) })
      if (ack === 'cancel') return 'cancel'
      if (ack !== offset + bytes.length) throw Error('Invalid media offset')
    }
    const saved = result(await wire.request('media.commit', { id }, dialogTimeout))
    if (saved !== 'error') id = undefined
    return saved
  } catch {
    return 'error'
  } finally {
    if (id) {
      try {
        wire.emit('media.abort', { id })
      } catch {
        // A closed port discards its unfinished transfers on the host.
      }
    }
  }
}
