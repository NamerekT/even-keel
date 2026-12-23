import { createHash } from 'node:crypto'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

/** The size of the large file of the tests. */
export const BIG = 30 * 1024 * 1024
export const CHUNK = 64 * 1024

/** Bytes that differ from piece to piece, made as they are read. */
export function* bytes(size: number): Generator<Buffer> {
  for (let at = 0; at < size; at += CHUNK) {
    const piece = Buffer.alloc(Math.min(CHUNK, size - at), at / CHUNK)
    piece.writeUInt32LE(at / CHUNK)
    yield piece
  }
}

export async function hashOf(body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): Promise<string> {
  const hash = createHash('sha256')
  for await (const piece of body) hash.update(piece)
  return hash.digest('hex')
}

setFlagsFromString('--expose-gc')
const collect = runInNewContext('gc') as () => void

/** What `work` adds at its peak to what this process holds outside the heap, where the bytes of a file lie; garbage does not count. */
export async function grown(work: () => Promise<void>): Promise<number> {
  const held = () => (collect(), process.memoryUsage().arrayBuffers)
  const before = held()
  let peak = before
  const timer = setInterval(() => (peak = Math.max(peak, held())), 20)
  try {
    await work()
  } finally {
    clearInterval(timer)
  }
  return peak - before
}
