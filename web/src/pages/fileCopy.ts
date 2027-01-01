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

/** The files of one message together: they go whole and in base64 in a body of 64 MiB (`MESSAGE_BYTES`, `MAX_ANSWER_BYTES`). */
export const MESSAGE_FILES_BYTES = 47 * 1024 * 1024

export const overLimit = (names: readonly string[]) => fail('file.overLimit', { name: names.join(', '), limit: MESSAGE_FILES_BYTES })

/** The files a message still takes beside the `held` bytes of those in it, and the names of the ones over. */
export function withinLimit(held: number, files: readonly File[]): { fits: File[]; over: string[] } {
  let room = MESSAGE_FILES_BYTES - held
  const fits: File[] = []
  const over: string[] = []
  for (const file of files) {
    if (file.size > room) over.push(file.name)
    else {
      room -= file.size
      fits.push(file)
    }
  }
  return { fits, over }
}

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
