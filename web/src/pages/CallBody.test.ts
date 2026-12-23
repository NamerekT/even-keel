// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CallIo } from '../../../src/sessions/callIo.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { LateContents } from '../ui/unfold.js'
import { CallBody, CallSources, type CallSource } from './CallBody.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const command: FeedLine = { at: '2026-11-29T18:47:00Z', kind: 'tool', tool: 't1', name: 'Bash', subject: 'Run the tests', text: 'Bash Run', detail: 'npm test' }

let root: Root
let host: HTMLElement
let answers: { give: (io: CallIo) => void; refuse: () => void }[]
let source: CallSource
const late = { wait: vi.fn(), arrive: vi.fn() }

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.clearAllMocks()
  answers = []
  source = { load: () => new Promise((give, fail) => answers.push({ give, refuse: () => fail(new Error('gone')) })), workdir: null, live: true }
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const render = (line: FeedLine) =>
  act(async () => root.render(createElement(LateContents, { value: late }, createElement(CallSources, { value: source }, createElement(CallBody, { call: { line, failure: null } })))))
const answer = (io: CallIo) => act(async () => answers.at(-1)!.give(io))
const button = () => host.querySelector<HTMLButtonElement>('[data-unfolds]')!

describe('what the feed follows in an open call (BTN-2322)', () => {
  it('goes on at the first answer and leaves the later output of a running command alone', async () => {
    await render(command)
    expect(late.arrive).not.toHaveBeenCalled()
    await answer({ input: { command: 'npm test' } })
    expect(late.arrive).toHaveBeenCalledTimes(1)
    await render({ ...command, took: 4_000 })
    await answer({ input: { command: 'npm test' }, output: 'all passed' })
    expect(host.textContent).toContain('all passed')
    expect(late.arrive).toHaveBeenCalledTimes(1)
  })

  it('goes on once more when a cut output is shown whole', async () => {
    await render({ ...command, took: 4_000 })
    await answer({ output: 'one', outputSize: 90_000 })
    expect(late.arrive).toHaveBeenCalledTimes(1)
    await act(async () => button().click())
    expect(late.wait).toHaveBeenCalledTimes(2)
    expect(late.arrive).toHaveBeenCalledTimes(1)
    await answer({ output: 'one two three' })
    expect(late.arrive).toHaveBeenCalledTimes(2)
  })

  it('goes on at the answer to "Try again"', async () => {
    await render({ ...command, took: 4_000 })
    await act(async () => answers.at(-1)!.refuse())
    await act(async () => button().click())
    late.arrive.mockClear()
    await answer({ output: 'one' })
    expect(late.arrive).toHaveBeenCalledTimes(1)
  })
})
