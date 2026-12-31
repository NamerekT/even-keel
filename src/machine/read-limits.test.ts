import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DONE_EVENT } from './runner.js'
import { noticeOf } from '../notice/notice.js'
import { carriedTaskFile, PART_BYTES } from './carried-file.js'
import { FILE_READ_MS, READ_MS } from './read-limits.js'
import { PROJECT } from './remote.fixture.js'
import { RemoteMachine } from './remote.js'

const flush = () => vi.advanceTimersByTimeAsync(0)
const idle = async (remote: RemoteMachine) => {
  const asked = remote.idle(0)
  await flush()
  return asked
}
const outcome = (call: Promise<unknown>) => call.then((value) => ({ value }), (error: unknown) => ({ notice: noticeOf(error) }))

describe('a read the page waits for has a deadline (EKR-237)', () => {
  const setup = (send?: () => Promise<number>) => {
    let seq = 0
    const sent: Array<{ type: string; args: unknown[] }> = []
    const log: string[] = []
    const remote = new RemoteMachine({
      send: async (_machine, command) => {
        sent.push({ type: command.type, args: (command.payload as { args: unknown[] }).args })
        return send === undefined ? ++seq : send()
      },
      machine: () => 'example', projectOf: () => PROJECT, projectOfSession: () => PROJECT, lastSession: () => undefined, saveSnapshot: () => {}, log: (line) => log.push(line),
    })
    const answer = (of: number, value: unknown) => remote.handlers().event('example', { seq: 1, type: DONE_EVENT, at: 0, payload: { seq: of, value } } as never)
    return { remote, sent, log, answer, transcript: remote.services().transcript }
  }

  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('fails a transcript read the machine never answers and no longer waits for it; the late answer harms nothing', async () => {
    const { remote, answer, transcript } = setup()
    const read = outcome(transcript.feed('session-1', 0))
    await vi.advanceTimersByTimeAsync(READ_MS - 1)
    expect(await idle(remote)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await read).toEqual({ notice: { code: 'machine.readLate', params: { seconds: READ_MS / 1000 } } })
    expect(await idle(remote)).toBe(true)
    await answer(1, { lines: [] })
    const again = transcript.feed('session-1', 0)
    await flush()
    await answer(2, { lines: ['whole'] })
    expect(await again).toEqual({ lines: ['whole'] })
    await vi.advanceTimersByTimeAsync(READ_MS * 2)
  })

  it('counts the time the command itself waits to be sent', async () => {
    let sentAt = (_seq: number): void => {}
    const { remote, answer, transcript } = setup(() => new Promise<number>((resolve) => (sentAt = resolve)))
    const read = outcome(transcript.record('session-1'))
    await vi.advanceTimersByTimeAsync(READ_MS)
    expect(await read).toMatchObject({ notice: { code: 'machine.readLate' } })
    sentAt(7)
    await flush()
    expect(await idle(remote)).toBe(true)
    await answer(7, {})
  })

  it('never puts the deadline on a command that changes something', async () => {
    const { remote, answer } = setup()
    const launched = remote.port().launch(PROJECT, 'ABC-1', undefined, { prompt: 'already prepared' })
    await flush()
    const posted = remote.services().chat.post('ABC-1', 'session-1', 'Go on.', [])
    await vi.advanceTimersByTimeAsync(FILE_READ_MS * 10)
    await answer(1, { sessionId: 'session-1' })
    await answer(2, undefined)
    expect(await launched).toEqual({ sessionId: 'session-1' })
    await posted
  })

  it("gives up on a tab's download the machine never answers, and never on a file it was asked to open (BTN-2211)", async () => {
    const { remote, answer } = setup()
    const tab = { project: 'p1', task: 'ABC-1', name: 'main' }
    const { browser } = remote.services()
    const late = outcome(browser.download(tab, 'd1'))
    const shown = browser.show(tab, 'index.html')
    await vi.advanceTimersByTimeAsync(FILE_READ_MS)
    expect(await late).toEqual({ notice: { code: 'machine.readLate', params: { seconds: FILE_READ_MS / 1000 } } })
    await vi.advanceTimersByTimeAsync(FILE_READ_MS)
    await answer(2, 'index')
    expect(await shown).toBe('index')
  })

  it("gives up on the list of a browser's sites the machine never answers, and never on a sign-out (BTN-2704)", async () => {
    const { remote, answer } = setup()
    const { browser } = remote.services()
    const list = outcome(browser.sites('p1'))
    const signedOut = browser.signOutSites('p1', { keep: [] })
    await vi.advanceTimersByTimeAsync(READ_MS)
    expect(await list).toEqual({ notice: { code: 'machine.readLate', params: { seconds: READ_MS / 1000 } } })
    await vi.advanceTimersByTimeAsync(FILE_READ_MS)
    await answer(2, undefined)
    await signedOut
  })

  it('lets a read go once its reader is gone, and never sends the signal to the machine', async () => {
    const { remote, sent, transcript } = setup()
    const gone = new AbortController()
    const feed = outcome(transcript.feed('session-1', 0, undefined, gone.signal))
    const image = outcome(transcript.image('session-1', 'call-1', 0, gone.signal))
    await flush()
    expect(sent).toEqual([{ type: 'transcript.feed', args: ['session-1', 0] }, { type: 'transcript.image', args: ['session-1', 'call-1', 0] }])
    gone.abort()
    expect(await feed).toHaveProperty('notice')
    expect(await image).toHaveProperty('notice')
    expect(await idle(remote)).toBe(true)
    await outcome(transcript.feed('session-1', 0, undefined, gone.signal))
    expect(sent).toHaveLength(2)
  })

  it('counts the deadline of a download by the part: a slow large file arrives whole, a part that never comes ends it', async () => {
    const { answer, transcript, sent } = setup()
    const bytes = Buffer.alloc(3 * PART_BYTES + 5, 7)
    const file = carriedTaskFile({ type: 'video/mp4', size: bytes.length, ref: 'ref-1' }, (ref, offset, length) => transcript.filePart('session-1', ref, offset, length))
    let got = 0
    const whole = (async () => {
      for await (const chunk of file.body) got += chunk.length
    })()
    for (let part = 0; part < 4; part += 1) {
      await vi.advanceTimersByTimeAsync(FILE_READ_MS - 1_000)
      const [, , offset, length] = sent[part]!.args as [string, string, number, number]
      await answer(part + 1, bytes.subarray(offset, offset + length).toString('base64'))
    }
    await whole
    expect(got).toBe(bytes.length)

    const stuck = outcome((async () => { for await (const _ of file.range!(0, 9)) { /* never comes */ } })())
    await vi.advanceTimersByTimeAsync(FILE_READ_MS)
    expect(await stuck).toMatchObject({ notice: { code: 'machine.readLate' } })
  })
})
