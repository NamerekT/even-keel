import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_BODY_BYTES } from '../link/protocol.js'
import { PART_BYTES, SHELF_MS, carriedTaskFile, fileShelf, type CarriedFile, type FileShelf } from './carried-file.js'

const collect = async (body: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const chunks: Buffer[] = []
  for await (const chunk of body) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

describe('a file carried over the link (EKR-230)', () => {
  let dir: string
  let clock: number
  let shelf: FileShelf
  const asked: Array<{ offset: number; length: number }> = []

  /** As the link carries it: every answer goes as JSON in one `command.done`, which must fit the body limit. */
  const overLink = <T>(value: T): T => {
    const post = JSON.stringify({ events: [{ seq: 1, type: 'command.done', at: 0, payload: { seq: 1, value } }] })
    expect(Buffer.byteLength(post)).toBeLessThanOrEqual(MAX_BODY_BYTES)
    return JSON.parse(post).events[0].payload.value as T
  }
  const hubFile = (carried: CarriedFile) =>
    carriedTaskFile(overLink(carried), async (ref, offset, length) => {
      asked.push({ offset, length })
      const part = await shelf.part(ref, offset, length)
      return part === undefined ? undefined : overLink(part)
    })

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'carried-'))
    clock = 1_000
    shelf = fileShelf(() => clock)
    asked.length = 0
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('carries a file up to the part size whole, as an older hub reads it', async () => {
    const bytes = randomBytes(PART_BYTES)
    await writeFile(join(dir, 'clip.mp4'), bytes)
    const carried = await shelf.file('video/mp4', join(dir, 'clip.mp4'))
    expect(carried).toEqual({ type: 'video/mp4', data: bytes.toString('base64') })
    const file = hubFile(carried!)
    expect(file.size).toBe(PART_BYTES)
    expect((await collect(file.body)).equals(bytes)).toBe(true)
  })

  it('carries a file over the body limit a part at a time, byte for byte', async () => {
    const bytes = randomBytes(20 * 1024 * 1024 + 123)
    await writeFile(join(dir, 'clip.mp4'), bytes)
    const carried = await shelf.file('video/mp4', join(dir, 'clip.mp4'))
    expect(carried).toEqual({ type: 'video/mp4', size: bytes.length, ref: expect.any(String) })
    const file = hubFile(carried!)
    expect(file).toMatchObject({ type: 'video/mp4', size: bytes.length })
    expect((await collect(file.body)).equals(bytes)).toBe(true)
    expect(asked).toHaveLength(Math.ceil(bytes.length / PART_BYTES))
  })

  it('reads a range by the parts it covers alone', async () => {
    const bytes = randomBytes(3 * PART_BYTES + 10)
    await writeFile(join(dir, 'clip.mp4'), bytes)
    const file = hubFile((await shelf.file('video/mp4', join(dir, 'clip.mp4')))!)
    const start = 2 * PART_BYTES + 5
    expect((await collect(file.range!(start, start + 99))).equals(bytes.subarray(start, start + 100))).toBe(true)
    expect(asked).toEqual([{ offset: start, length: 100 }])
  })

  it('carries a large picture already read as base64 by its parts too', async () => {
    const bytes = randomBytes(PART_BYTES + 1)
    const carried = shelf.data('image/png', bytes.toString('base64'))
    expect(carried).toMatchObject({ size: bytes.length, ref: expect.any(String) })
    expect((await collect(hubFile(carried).body)).equals(bytes)).toBe(true)
    expect(shelf.data('image/png', 'iVBORw==')).toEqual({ type: 'image/png', data: 'iVBORw==' })
  })

  it('gives nothing for a path that is no file', async () => {
    expect(await shelf.file('video/mp4', join(dir, 'gone.mp4'))).toBeUndefined()
    expect(await shelf.file('video/mp4', dir)).toBeUndefined()
  })

  it('forgets a handle unread for the shelf time, and the hub\'s stream fails instead of hanging', async () => {
    await writeFile(join(dir, 'clip.mp4'), randomBytes(PART_BYTES + 1))
    const carried = (await shelf.file('video/mp4', join(dir, 'clip.mp4'))) as { ref: string }
    clock += SHELF_MS
    expect(await shelf.part(carried.ref, 0, 10)).toBeDefined()
    clock += SHELF_MS + 1
    expect(await shelf.part(carried.ref, 0, 10)).toBeUndefined()
    await expect(collect(hubFile(carried as CarriedFile).body)).rejects.toThrow("the machine no longer has the file's bytes from 0")
  })
})
