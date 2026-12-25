import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { checkGoogle } from './google-check.js'
import { FALLBACK_LIVE_MODEL, LIVE_MODEL, type UpstreamHandlers } from './google.js'

type Sent = Record<string, any>
interface Line {
  on: UpstreamHandlers
  sent: Sent[]
  closed: boolean
}

function google() {
  const lines: Line[] = []
  const connect = (_key: string, on: UpstreamHandlers) => {
    const line: Line = { on, sent: [], closed: false }
    lines.push(line)
    return { send: (message: object) => void line.sent.push(message), close: () => void (line.closed = true) }
  }
  return { lines, connect }
}
const chunks = (line: Line) => line.sent.filter((each) => each.realtimeInput?.audio !== undefined).length

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('the check of the Google key', () => {
  it('says the phrase at the speed of speech and times the first words', async () => {
    const { lines, connect } = google()
    const answer = checkGoogle('fake-key', Buffer.alloc(3200 * 5), connect)
    lines[0]!.on.open()
    expect(lines[0]!.sent[0]!.setup.model).toBe(`models/${LIVE_MODEL}`)
    lines[0]!.on.message({ setupComplete: {} })
    vi.advanceTimersByTime(200)
    expect(chunks(lines[0]!)).toBe(3)
    vi.advanceTimersByTime(400)
    expect(chunks(lines[0]!)).toBe(5)
    expect(lines[0]!.sent.at(-1)).toEqual({ realtimeInput: { audioStreamEnd: true } })
    lines[0]!.on.message({ serverContent: { interimInputTranscription: { text: 'Hello' } } })
    expect(await answer).toEqual({ ok: true, ms: 600 })
    expect(lines[0]!.closed).toBe(true)
  })

  it('a refused key ends it; any other refusal asks the next model', async () => {
    const refused = google()
    const key = checkGoogle('fake-key', Buffer.alloc(3200), refused.connect)
    refused.lines[0]!.on.close(1007, 'API key not valid. Please pass a valid API key.')
    expect(await key).toEqual({ ok: false, why: 'key' })
    expect(refused.lines).toHaveLength(1)

    const spent = google()
    const quota = checkGoogle('fake-key', Buffer.alloc(3200), spent.connect)
    spent.lines[0]!.on.close(1011, 'You exceeded your current quota')
    await vi.advanceTimersByTimeAsync(0)
    spent.lines[1]!.on.open()
    expect(spent.lines[1]!.sent[0]!.setup.model).toBe(`models/${FALLBACK_LIVE_MODEL}`)
    spent.lines[1]!.on.close(1011, 'You exceeded your current quota')
    expect(await quota).toEqual({ ok: false, why: 'quota' })
  })

  it('tells a silent network from a refusal of Google itself', async () => {
    const lost = google()
    const silent = checkGoogle('fake-key', Buffer.alloc(3200), lost.connect)
    lost.lines[0]!.on.close(1006, '')
    await vi.advanceTimersByTimeAsync(0)
    vi.advanceTimersByTime(15_000)
    expect(await silent).toEqual({ ok: false, why: 'silent' })

    const wordless = google()
    const failed = checkGoogle('fake-key', Buffer.alloc(3200), wordless.connect)
    for (const at of [0, 1]) {
      wordless.lines[at]!.on.message({ setupComplete: {} })
      await vi.advanceTimersByTimeAsync(15_000)
    }
    expect(await failed).toEqual({ ok: false, why: 'failed' })
  })
})
