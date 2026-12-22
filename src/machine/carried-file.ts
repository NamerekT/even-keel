import { randomUUID } from 'node:crypto'
import { open, readFile, stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { MAX_BODY_BYTES } from '../link/protocol.js'
import { fail } from '../notice/notice.js'
import type { TaskFile } from '../tracker/source.js'

/**
 * The largest file carried whole, and the largest part of a larger one (EKR-230): its base64 in one `command.done` still
 * fits the link's body limit. A file up to it goes as before, so an older hub reads it.
 */
export const PART_BYTES = Math.floor((MAX_BODY_BYTES * 3) / 4) - 64 * 1024

/** How long the machine keeps a large file's handle after the hub's last read of a part. */
export const SHELF_MS = 10 * 60_000

/** A file read on the machine, carried through the link whole as base64. */
export interface CarriedWhole {
  type: string
  data: string
}

/** A file over `PART_BYTES`: the hub reads it a part at a time by `ref` (`TranscriptReads.filePart`). */
export interface CarriedParts {
  type: string
  size: number
  ref: string
}

export type CarriedFile = CarriedWhole | CarriedParts

/** The machine's side: a file whole, or a handle the hub reads its parts by. */
export interface FileShelf {
  /** The file at `path`; `undefined` — gone, or not a file. Over `limit` bytes it fails with `share.tooLarge`. */
  file(type: string, path: string, limit?: number): Promise<CarriedFile | undefined>
  /** A file already read as base64, such as a picture of a transcript. */
  data(type: string, data: string): CarriedFile
  /** Up to `length` bytes (at most `PART_BYTES`) of a handle's file from `offset`, as base64; `undefined` — the handle or the file is gone. */
  part(ref: string, offset: number, length: number): Promise<string | undefined>
}

const gigabytes = (bytes: number): string => String(Number((bytes / 1024 ** 3).toFixed(2)))

export function fileShelf(now: () => number = Date.now): FileShelf {
  const kept = new Map<string, { source: string | Buffer; size: number; touched: number }>()
  const sweep = () => {
    for (const [ref, entry] of kept) if (now() - entry.touched > SHELF_MS) kept.delete(ref)
  }
  const keep = (type: string, source: string | Buffer, size: number): CarriedParts => {
    sweep()
    const ref = randomUUID()
    kept.set(ref, { source, size, touched: now() })
    return { type, size, ref }
  }
  return {
    async file(type, path, limit = Infinity) {
      const info = await stat(path).catch(() => undefined)
      if (info === undefined || !info.isFile()) return undefined
      if (info.size > limit) throw fail('share.tooLarge', { size: gigabytes(Math.max(info.size, limit * 1.01)), limit: gigabytes(limit) })
      if (info.size > PART_BYTES) return keep(type, path, info.size)
      return readFile(path).then((data) => ({ type, data: data.toString('base64') }), () => undefined)
    },
    data(type, data) {
      if (Math.floor((data.length * 3) / 4) <= PART_BYTES) return { type, data }
      const bytes = Buffer.from(data, 'base64')
      return bytes.length > PART_BYTES ? keep(type, bytes, bytes.length) : { type, data }
    },
    async part(ref, offset, length) {
      sweep()
      const entry = kept.get(ref)
      if (entry === undefined) return undefined
      entry.touched = now()
      const size = Math.max(0, Math.min(length, PART_BYTES, entry.size - offset))
      if (Buffer.isBuffer(entry.source)) return entry.source.subarray(offset, offset + size).toString('base64')
      const handle = await open(entry.source, 'r').catch(() => undefined)
      if (handle === undefined) return undefined
      try {
        const buffer = Buffer.alloc(size)
        const { bytesRead } = await handle.read(buffer, 0, size, offset)
        return buffer.subarray(0, bytesRead).toString('base64')
      } finally {
        await handle.close()
      }
    },
  }
}

/** Reads part of a handle's file on its machine (`FileShelf.part` over the link). */
export type PartReader = (ref: string, offset: number, length: number) => Promise<string | undefined>

/**
 * The hub's side: a carried file as the page's answer streams it. A large one is read a part at a time, and a range only
 * by the parts it covers, so a video's seek does not carry the whole file.
 */
export function carriedTaskFile(file: CarriedFile, read: PartReader): TaskFile {
  if (!('ref' in file)) {
    const data = Buffer.from(file.data, 'base64')
    return { type: file.type, size: data.length, body: Readable.from([data]) }
  }
  const { ref, size } = file
  async function* pieces(start: number, end: number): AsyncGenerator<Uint8Array> {
    for (let at = start; at <= end; ) {
      const data = await read(ref, at, Math.min(PART_BYTES, end + 1 - at))
      const bytes = data === undefined ? undefined : Buffer.from(data, 'base64')
      if (bytes === undefined || bytes.length === 0) throw new Error(`the machine no longer has the file's bytes from ${at} of ${size}`)
      yield bytes
      at += bytes.length
    }
  }
  return { type: file.type, size, body: pieces(0, size - 1), range: (start, end) => pieces(start, end) }
}
