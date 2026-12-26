import { rmSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { serverFixture } from '../test/server.fixture.js'
import { carriedTaskFile, PART_BYTES } from './machine/carried-file.js'
import { fail } from './notice/notice.js'
import type { ServerDeps } from './server-control.js'

/** A read that ends only when its reader is gone, as one the machine never answers. */
const never = (signals: AbortSignal[]) => (signal: AbortSignal | undefined): Promise<never> => {
  signals.push(signal!)
  return new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('the reader is gone')), { once: true }))
}

describe('a request the browser closed leaves no read behind (EKR-237)', () => {
  let ended: () => Promise<void> = async () => {}
  const serve = async (overrides: Partial<ServerDeps>) => {
    const { base, publicDir, close } = await serverFixture(overrides)
    ended = async () => {
      await close()
      rmSync(publicDir, { recursive: true, force: true })
    }
    return base
  }
  const running = async (base: string, id: string) => ((await (await fetch(`${base}/api/downloads/${id}`)).json()) as { running: boolean }).running
  afterEach(() => ended())

  it('lets go of a transcript, a record, a picture and both kinds of files', async () => {
    const signals: AbortSignal[] = []
    const wait = never(signals)
    const base = await serve({
      sessionRecord: (_id, signal) => wait(signal),
      transcript: (_id, _after, _cut, signal) => wait(signal),
      transcriptImage: (_id, _tool, _index, signal) => wait(signal),
      inboxFile: (_id, _name, signal) => wait(signal),
      sharedFile: (_id, _tool, _index, signal) => wait(signal),
    })
    const tab = new AbortController()
    const paths = ['', '/transcript?after=0', '/images/call-1/0', '/files/notes.zip', '/shared/call-2/0']
    const asked = paths.map((path) => fetch(`${base}/api/sessions/session-1${path}`, { signal: tab.signal }).catch(() => 'closed'))
    await vi.waitFor(() => expect(signals).toHaveLength(paths.length))
    expect(signals.some((signal) => signal.aborted)).toBe(false)
    tab.abort()
    expect(await Promise.all(asked)).toEqual(paths.map(() => 'closed'))
    await vi.waitFor(() => expect(signals.every((signal) => signal.aborted)).toBe(true))
  })

  it('lets go of the part a cancelled download waits for', async () => {
    const parts: AbortSignal[] = []
    const base = await serve({
      sharedFile: async (_id, _tool, _index, signal) =>
        carriedTaskFile({ type: 'application/zip', size: 2 * PART_BYTES, ref: 'ref-1' }, async (_ref, offset, length) =>
          offset === 0 ? Buffer.alloc(length, 7).toString('base64') : never(parts)(signal)),
    })
    const tab = new AbortController()
    const response = await fetch(`${base}/api/sessions/session-1/shared/call-1/0?download=click-1`, { signal: tab.signal })
    const read = response.arrayBuffer().catch(() => 'cancelled')
    await vi.waitFor(() => expect(parts).toHaveLength(1))
    expect(await running(base, 'click-1')).toBe(true)
    expect(await running(base, 'click-2')).toBe(false)
    tab.abort()
    expect(await read).toBe('cancelled')
    await vi.waitFor(() => expect(parts[0]!.aborted).toBe(true))
    await vi.waitFor(async () => expect(await running(base, 'click-1')).toBe(false))
  })

  it('counts a download as over once its file is whole', async () => {
    const base = await serve({})
    const response = await fetch(`${base}/api/sessions/0a1b2c3d/files/clip.mp4?download=click-3`)
    expect(await response.text()).toBe('0123456789')
    await vi.waitFor(async () => expect(await running(base, 'click-3')).toBe(false))
  })

  it('tells the page of a machine that did not answer by the notice', async () => {
    const base = await serve({ transcript: async () => { throw fail('machine.readLate', { seconds: 60 }) } })
    const refused = await fetch(`${base}/api/sessions/session-1/transcript`)
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ notice: { code: 'machine.readLate', params: { seconds: 60 } } })
  })
})
