import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { notice, NoticeError, type Notice } from '../../../src/notice/notice.js'
import { taskRun, type TaskRun } from '../../../src/sessions/runs.js'
import { RUN_SAVED_MS, RUN_SETTLE_MS, RunSaver } from './runSaver.js'

const LOST = new NoticeError(notice('request.noAnswer', {}))

/** A server that keeps a run; each write waits until the test answers it. */
function bench(saved: TaskRun | undefined = undefined) {
  const server = { run: saved }
  const writes: { run: TaskRun; answer: () => Promise<void>; refuse: () => Promise<void> }[] = []
  const lost: Notice[] = []
  const saver = new RunSaver({
    saved: () => server.run,
    write: (run) =>
      new Promise<void>((resolve, reject) => {
        writes.push({
          run,
          answer: async () => {
            server.run = run
            resolve()
            await vi.advanceTimersByTimeAsync(0)
          },
          refuse: async () => {
            reject(LOST)
            await vi.advanceTimersByTimeAsync(0)
          },
        })
      }),
    landed: () => {},
    lost: (failure) => lost.push(failure),
  })
  const settle = () => vi.advanceTimersByTimeAsync(RUN_SETTLE_MS)
  return { server, saver, writes, lost, settle }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe("the card's launch saved by itself (BTN-2511)", () => {
  it('sends several presses as one write, a second after the last one', async () => {
    const { saver, writes, settle } = bench(taskRun({ machines: ['pc'] }))
    saver.pick({ machines: [] })
    await vi.advanceTimersByTimeAsync(RUN_SETTLE_MS - 1)
    saver.pick({ machines: ['srv'] })
    await vi.advanceTimersByTimeAsync(RUN_SETTLE_MS - 1)
    expect(writes).toHaveLength(0)
    await settle()
    expect(writes.map((each) => each.run)).toEqual([taskRun({ machines: ['srv'] })])
  })

  it('says "saved" for a while once the write landed', async () => {
    const { saver, writes, settle } = bench()
    saver.pick({ machines: ['pc'] })
    await settle()
    expect(saver.view().saved).toBe(false)
    await writes[0]!.answer()
    expect(saver.view().saved).toBe(true)
    await vi.advanceTimersByTimeAsync(RUN_SAVED_MS)
    expect(saver.view().saved).toBe(false)
  })

  it('writes nothing when the picks came back to what is saved', async () => {
    const { saver, writes, settle } = bench(taskRun({ machines: ['pc'] }))
    saver.pick({ machines: ['pc', 'srv'] })
    saver.pick({ machines: ['pc'] })
    await settle()
    expect(writes).toHaveLength(0)
    expect(saver.view().saved).toBe(false)
  })

  it('sends a pick made during a write after it, one at a time', async () => {
    const { saver, writes, settle } = bench()
    saver.pick({ machines: ['pc'] })
    await settle()
    saver.pick({ machines: ['srv'] })
    await settle()
    expect(writes).toHaveLength(1)
    await writes[0]!.answer()
    expect(saver.shown().machines).toEqual(['srv'])
    expect(writes.map((each) => each.run.machines)).toEqual([['pc'], ['srv']])
    await writes[1]!.answer()
    expect(saver.view()).toMatchObject({ saved: true, failure: null })
  })

  it('takes a pick back even while the page still holds the run of before the write', async () => {
    const { server, saver, writes, settle } = bench(taskRun({ machines: ['pc'] }))
    saver.pick({ machines: ['srv'] })
    await settle()
    saver.pick({ machines: ['pc'] })
    await settle()
    const before = server.run
    const answered = writes[0]!.answer()
    server.run = before
    await answered
    expect(writes.map((each) => each.run.machines)).toEqual([['srv'], ['pc']])
  })

  it('sends the pending pick at once when the card closes', async () => {
    const { saver, writes, lost } = bench()
    saver.pick({ machines: ['pc'] })
    saver.leave()
    expect(writes.map((each) => each.run.machines)).toEqual([['pc']])
    await writes[0]!.answer()
    expect(lost).toEqual([])
  })

  it('does not wait for the write under way when the page goes away', async () => {
    const { saver, writes, settle } = bench()
    saver.pick({ machines: ['pc'] })
    await settle()
    saver.pick({ machines: ['srv'] })
    saver.hide()
    saver.hide()
    expect(writes.map((each) => each.run.machines)).toEqual([['pc'], ['srv']])
  })

  it('keeps a refused pick with its reason until a try lands', async () => {
    const { saver, writes, settle } = bench()
    saver.pick({ machines: ['pc'] })
    await settle()
    await writes[0]!.refuse()
    expect(saver.shown().machines).toEqual(['pc'])
    expect(saver.view()).toMatchObject({ saved: false, sending: false, failure: { code: 'request.noAnswer' } })
    saver.flush()
    expect(saver.view()).toMatchObject({ sending: true, failure: { code: 'request.noAnswer' } })
    await writes[1]!.answer()
    expect(saver.view()).toMatchObject({ saved: true, failure: null })
  })

  it('tries a refused pick once more on closing and then says it is lost', async () => {
    const { saver, writes, lost, settle } = bench()
    saver.pick({ machines: ['pc'] })
    await settle()
    await writes[0]!.refuse()
    expect(lost).toEqual([])
    saver.leave()
    expect(writes).toHaveLength(2)
    await writes[1]!.refuse()
    expect(lost).toMatchObject([{ code: 'request.noAnswer' }])
    await settle()
    expect(writes).toHaveLength(2)
  })

  it('says a write under way at the closing is lost', async () => {
    const { saver, writes, lost, settle } = bench()
    saver.pick({ machines: ['pc'] })
    await settle()
    saver.leave()
    await writes[0]!.refuse()
    expect(lost).toHaveLength(1)
  })

  it("follows the server's run while nothing of its own waits", async () => {
    const { server, saver } = bench(taskRun({ profile: 'deep' }))
    server.run = taskRun({ profile: 'quick' })
    expect(saver.shown().profile).toBe('quick')
  })

  it('keeps its own pick over a change made elsewhere, and that change in the parts it did not touch', async () => {
    const { server, saver, writes, settle } = bench(taskRun({ profile: 'deep', machines: ['pc'] }))
    saver.pick({ machines: ['srv'] })
    server.run = taskRun({ profile: 'quick', machines: ['mini'] })
    expect(saver.shown()).toMatchObject({ profile: 'quick', machines: ['srv'] })
    await settle()
    expect(writes[0]!.run).toEqual(taskRun({ profile: 'quick', machines: ['srv'] }))
  })
})
