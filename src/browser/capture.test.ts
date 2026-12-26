import type { Page } from 'playwright-core'
import { describe, expect, it, vi } from 'vitest'
import { TOLD } from './capture-page.js'
import { Capture, type CaptureRoom } from './capture.js'

/** A page of captures that only keeps what it was told; `tells` — it says something of a capture. */
function room(sourceOf: CaptureRoom['sourceOf']) {
  const calls: string[] = []
  let heard: (told: { name: string; payload: string }) => void = () => {}
  const made: CaptureRoom = {
    cdp: {
      send: (async (_method: string, params?: { expression?: string }) => void calls.push(params?.expression ?? '')) as CaptureRoom['cdp']['send'],
      on: ((_event: string, listener: typeof heard) => void (heard = listener)) as unknown as CaptureRoom['cdp']['on'],
    },
    sourceOf,
    onClose: () => {},
    close: async () => {},
  }
  const id = () => /^evenKeelCapture\("([^"]+)"/.exec(calls.find((each) => each.includes('"start"'))!)![1]!
  return { made, calls, tells: (head: object) => heard({ name: TOLD, payload: `${id()} ${JSON.stringify(head)}\n` }) }
}

const events = { opened: async () => {}, frame: () => {}, still: () => {}, failed: () => {} }

describe('Capture of a view of the desktop app', () => {
  it('gives a fresh id at each capture it asks one for, and says when it is over', async () => {
    let asked = 0
    const done = vi.fn()
    const { made, calls, tells } = room(async () => ({ stream: () => `id-${++asked}`, done }))
    const capturing = await new Capture(async () => made, () => {}).start({} as Page, { width: 10, height: 10, density: 1 }, events)

    tells({ is: 'wants' })
    tells({ is: 'wants' })
    await vi.waitFor(() => expect(calls.filter((each) => each.includes('"take"')).map((each) => /"(id-\d)"/.exec(each)![1])).toEqual(['id-1', 'id-2']))
    expect(done).not.toHaveBeenCalled()

    capturing.close()
    expect(done).toHaveBeenCalledOnce()
  })

  it('is over too when its capture fails', async () => {
    const done = vi.fn()
    const { made, tells } = room(async () => ({ stream: () => 'id', done }))
    await new Capture(async () => made, () => {}).start({} as Page, { width: 10, height: 10, density: 1 }, events)

    tells({ is: 'failed', why: 'Permission denied' })
    expect(done).toHaveBeenCalledOnce()
  })
})
