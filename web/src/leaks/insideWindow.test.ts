// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../src/notice/notice.js'
import { DEFAULT_LEAK_NORMS, type LeakId, type LeaksQuery } from '../../../src/stats/leaks.js'
import { t } from '../i18n/index.js'
import type { LiveSource } from '../live/connection.js'
import { LiveProvider } from '../live/context.js'
import { createFakeSource } from '../live/fake.js'
import { fakeLeaks } from '../live/fakeLeaks.js'
import { FindingModal } from './FindingModal.js'
import { findingRows } from './findings.js'

// What a finding's window reads as a row is opened (BTN-2524).

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const fake = createFakeSource('?delay=0')
const query: LeaksQuery = { scope: 'all', account: null, tz: 'UTC', from: '2026-11-01', to: '2026-11-30', project: 'id-abc' }
const answer = fakeLeaks(null, query, 'ABC', DEFAULT_LEAK_NORMS)
const leaks = answer.state === 'ok' ? answer.data : (undefined as never)
const words = t.leaks.window.inside

const inside = vi.fn<LiveSource['leakInside']>()
const call = vi.fn<LiveSource['call']>()
const transcript = vi.fn<LiveSource['transcript']>()

let root: Root

const step = async (run: () => void = () => {}) => {
  await act(async () => run())
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))
}
const one = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)]
const press = (selector: string, index = 0) => step(() => all(selector)[index]!.click())
const pick = (index: number) => press('.finding__row', index)
const text = () => one('.finding__inside').textContent
const FAILED = '.finding__inside .read-failure'

async function open(id: LeakId) {
  const row = findingRows(leaks, null).find((each) => each.id === id)!
  const modal = createElement(FindingModal, {
    row, query, leaks, inventory: null, project: 'ABC', projectId: 'id-abc', period: 'November', names: {}, onUnused: () => {}, onNorm: () => {}, onClose: () => {},
  })
  root = createRoot(document.body.appendChild(document.createElement('div')))
  const source = { ...fake, leakInside: inside, call, transcript }
  await step(() => root.render(createElement(LiveProvider, { source, children: createElement(MemoryRouter, {}, modal) })))
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  inside.mockImplementation((of) => fake.leakInside(of))
  call.mockImplementation((session, tool, asked) => fake.call(session, tool, asked))
  transcript.mockImplementation((session, after) => fake.transcript(session, after))
})

afterEach(async () => {
  await act(async () => root.unmount())
  document.body.innerHTML = ''
  vi.resetAllMocks()
})

describe('the details of a row', () => {
  it('are asked for the row opened, with the page’s own filters, and once a window', async () => {
    await open('ramp')
    const asked = (index: number) => ({ ...query, of: { finding: 'ramp', session: leaks.ramp.rows[index]!.sessionId } })
    expect(inside.mock.calls).toEqual([[asked(0)]])
    await pick(1)
    await pick(0)
    expect(inside.mock.calls).toEqual([[asked(0)], [asked(1)]])
    expect(one('.finding__piece').textContent).toContain(words.start)
  })

  it('keep their room while they are read', async () => {
    inside.mockReturnValue(new Promise(() => {}))
    await open('heavy')
    expect([all('.finding__bone').length, one('.finding__answer').textContent]).toEqual([6, ''])
    expect(call).not.toHaveBeenCalled()
  })

  it.each<[string, () => void]>([
    ['the read fails', () => inside.mockRejectedValueOnce(fail('machine.readLate', { seconds: 60 }))],
    ['the database does not answer', () => inside.mockResolvedValueOnce({ state: 'error', error: 'timeout' })],
  ])('say so when %s, and "Retry" reads them anew', async (_case, refuse) => {
    refuse()
    await open('reread')
    expect([all('.finding__piece').length, one(`${FAILED} [role="alert"]`) !== null]).toEqual([0, true])
    await press(`${FAILED} button`)
    expect([all('.finding__piece').length, one(FAILED)]).toEqual([4, null])
  })

  it('late ones of a row left meanwhile do not show in the row picked after it', async () => {
    const late: (() => void)[] = []
    inside.mockImplementationOnce((of) => new Promise((resolve) => late.push(() => resolve(fake.leakInside(of)))))
    await open('heavy')
    inside.mockReturnValue(new Promise(() => {}))
    await pick(1)
    await step(() => late[0]!())
    expect(all('.finding__bone')).toHaveLength(6)
    await pick(0)
    expect(all('.finding__bone')).toHaveLength(0)
    expect(all('.finding__piece').length).toBeGreaterThan(0)
  })
})

describe('the start of the heaviest answer', () => {
  it('is asked of the heaviest call and numbered', async () => {
    call.mockResolvedValue({ output: 'first\nsecond' })
    await open('heavy')
    expect(call.mock.calls).toEqual([[expect.any(String), 'toolu_fake_c7', { start: true }]])
    expect(all('.finding__line').map((line) => line.textContent)).toEqual(['1first', '2second'])
  })

  it('from a machine of an older build is cut from the whole answer, not taken from its end', async () => {
    call.mockImplementation(async (_session, _tool, asked) => (asked?.all === true ? { output: 'the start\nthe end' } : { output: 'the end', outputSize: 17 }))
    await open('heavy')
    expect(all('.finding__line').map((line) => line.textContent)).toEqual(['1the start', '2the end'])
  })

  it.each([
    ['the transcript is gone', null, words.gone],
    ['the answer is empty', { output: ' \n' }, words.empty],
  ])('is words when %s', async (_case, io, said) => {
    call.mockResolvedValue(io)
    await open('heavy')
    expect(one('.finding__answer').textContent).toBe(said)
  })

  it('failed alone, leaves the list of calls in place and can be read again', async () => {
    call.mockRejectedValueOnce(fail('machine.readLate', { seconds: 60 }))
    await open('heavy')
    expect([all('.finding__piece').length, one('.finding__answer')]).toEqual([5, null])
    await press(`${FAILED} button`)
    expect(all('.finding__line').length).toBeGreaterThan(0)
  })
})

describe('a loop', () => {
  const [row] = leaks.loops.rows
  const command = 'cd app && npm run build -- --mode production --profile'

  it('shows the whole command and error of its call', async () => {
    call.mockResolvedValue({ input: { command, description: 'Build' }, output: 'line one\nline two' })
    await open('loops')
    expect(all('.finding__text').map((each) => each.textContent)).toEqual([command, 'line one\nline two'])
    expect(call.mock.calls[0]!.slice(0, 2)).toEqual([row!.sessionId, row!.callId])
  })

  it('of another tool shows each argument on a line of its own', async () => {
    call.mockResolvedValue({ input: { file_path: 'a.ts', limit: 5 }, output: 'none' })
    await open('loops')
    expect(one('.finding__text').textContent).toBe('file_path: a.ts\nlimit: 5')
  })

  it.each<[string, () => void, string]>([
    ['the transcript has no such call', () => call.mockResolvedValue(null), words.cut],
    ['the machine does not answer', () => call.mockRejectedValue(fail('machine.readLate', { seconds: 60 })), t.common.retry],
  ])('keeps the texts Tally has when %s, and says why they are cut', async (_case, refuse, said) => {
    refuse()
    await open('loops')
    expect(all('.finding__text').map((each) => each.textContent)).toEqual(['npm run build', row!.error])
    expect(text()).toContain(said)
  })
})

it('a pressed call opens the chat of its session, standing at that call', async () => {
  await open('ramp')
  // Cart.tsx, the first call after the start.
  await press('.finding__piece--go', 1)
  await vi.waitFor(async () => {
    await step()
    expect(document.querySelector('.tools--focus')?.getAttribute('data-call')).toBe('toolu_fake_c1')
  }, 8_000)
  expect(transcript.mock.calls[0]![0]).toBe(leaks.ramp.rows[0]!.sessionId)
  expect(document.querySelector('.transcript__scroll--placing')).toBeNull()
}, 15_000)
