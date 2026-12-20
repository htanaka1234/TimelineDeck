export const maxMediaBytes = 128 * 1024 * 1024
export type Media = { format: 'image' | 'mp4'; url: string } | { format: 'png' | 'mp4'; bytes: ArrayBuffer }
export type SaveResult = 'ok' | 'cancel' | 'error'
export type SaveMedia = (media: Media) => Promise<SaveResult>

export function mediaURL(format: unknown, value: unknown) {
  if (typeof value !== 'string' || (format !== 'image' && format !== 'mp4')) return
  const url = URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.username || url.password) return
  if (url.origin !== (format === 'mp4' ? 'https://video.twimg.com' : 'https://pbs.twimg.com')) return
  return url.href
}

export function imageExtension(bytes: Uint8Array) {
  return bytes[0] === 0x89 ? 'png' : bytes[0] === 0xff ? 'jpg' : 'webp'
}
