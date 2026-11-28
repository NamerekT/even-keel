import { fail, notice, type Notice } from '../../../src/notice/notice.js'

/**
 * Copies of `files` in memory, read the moment they are attached (BTN-1841). A phone's picker hands a lazy reference
 * to a content URI: once the file changes or the browser loses access to it, every later read — the tile's preview,
 * the send — fails with `NotReadableError`. A file that cannot be read even now is left out and named in `unread`.
 */
export async function inMemory(files: readonly File[]): Promise<{ files: File[]; unread: string[] }> {
  const read = await Promise.all(
    files.map(async (file) => {
      try {
        return new File([await file.arrayBuffer()], file.name, { type: file.type, lastModified: file.lastModified })
      } catch {
        return file.name
      }
    }),
  )
  return { files: read.filter((each) => typeof each !== 'string'), unread: read.filter((each) => typeof each === 'string') }
}

export const unreadable = (names: readonly string[]): Notice => notice('file.unreadable', { name: names.join(', ') })

/** A file's bytes as base64 for a chat message; a file that cannot be read any more is a notice naming it. */
export async function encoded(file: File): Promise<{ name: string; data: string }> {
  let bytes: Uint8Array
  try {
    bytes = new Uint8Array(await file.arrayBuffer())
  } catch (reason) {
    throw fail('file.gone', { name: file.name }, {}, { cause: reason })
  }
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return { name: file.name, data: btoa(binary) }
}
