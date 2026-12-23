import { createHash } from 'node:crypto'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

/** The size of the large file of the tests. */
export const BIG = 30 * 1024 * 1024
/** The time limit of a test of `BIG`: a second or two of work, many times longer on a busy machine. */
export const BIG_LIMIT = 60_000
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
const gc = runInNewContext('gc') as () => void
/** Twice: V8 frees the buffers of one collection in the background, and the next one waits for that. */
const collect = () => (gc(), gc())
/** Growth below this is taken as read, garbage and all: a collection on every look slows the work several times. */
const SMALL = BIG / 4

/** What `work` adds at its peak to what this process holds outside the heap, where the bytes of a file lie; garbage past `SMALL` does not count. */
export async function grown(work: () => Promise<void>): Promise<number> {
  const outside = () => process.memoryUsage().arrayBuffers
  collect()
  const before = outside()
  let peak = 0
  const look = () => {
    if (outside() - before > SMALL) collect()
    peak = Math.max(peak, outside() - before)
  }
  const timer = setInterval(look, 5)
  try {
    await work()
  } finally {
    clearInterval(timer)
  }
  return peak
}
