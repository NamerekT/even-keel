// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { turnLineShown, useTurnOver, useTurnPhase } from './TurnLine.js'
import type { TurnFacts } from './turnPhase.js'

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

let host: HTMLElement
let root: Root

function Probe({ resting }: { resting: boolean }) {
  return createElement('b', null, String(useTurnOver(resting)))
}

const draw = async (resting: boolean) => {
  await act(async () => root.render(createElement(Probe, { resting })))
  return host.textContent
}
const wait = async (ms: number) => {
  await act(async () => vi.advanceTimersByTime(ms))
  return host.textContent
}

beforeEach(() => {
  vi.useFakeTimers()
  host = document.createElement('div')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
})

describe('useTurnOver', () => {
  it('is over at once in a chat opened on a session at rest', async () => {
    expect(await draw(true)).toBe('true')
  })

  it("is over a moment after the session stops working: the turn's last lines may still be on their way", async () => {
    expect(await draw(false)).toBe('false')
    expect(await draw(true)).toBe('false')
    expect(await wait(200)).toBe('false')
    expect(await wait(400)).toBe('true')
  })

  it('is not over when the session goes on working within that moment', async () => {
    await draw(false)
    await draw(true)
    await wait(200)
    await draw(false)
    expect(await wait(1000)).toBe('false')
  })

  it('goes on at once with the next turn', async () => {
    await draw(true)
    expect(await draw(false)).toBe('false')
  })
})

describe('useTurnPhase', () => {
  const Phase = ({ facts }: { facts: TurnFacts | null }) => createElement('b', null, String(useTurnPhase(facts)?.kind))
  const told = async (over: Partial<TurnFacts> | null) => {
    const sent = new Date(Date.now() - 1000).toISOString()
    const facts = over === null ? null : { working: true, turn: null, lastReplyAt: null, answers: [sent], delivering: false, ...over }
    await act(async () => root.render(createElement(Phase, { facts })))
    return host.textContent
  }

  it('keeps a start it has seen until the message lands: the process is up before the transcript has the prompt (BTN-2239)', async () => {
    expect(await told({ starting: true })).toBe('starting')
    expect(await told({})).toBe('starting')
    expect(await told({ lastReplyAt: new Date().toISOString(), turn: { startedAt: new Date().toISOString(), tool: null } })).toBe('thinking')
    expect(await told({})).toBe('delivering')
  })

  it('lets go of the start as the send is refused', async () => {
    expect(await told({ starting: true })).toBe('starting')
    expect(await told(null)).toBe('undefined')
    expect(await told({})).toBe('delivering')
  })
})

it('shows no line at rest and while an answer is on its way (BTN-1362)', () => {
  expect(turnLineShown(null)).toBe(false)
  expect(turnLineShown({ kind: 'delivering', since: '2026-01-01T10:00:00Z' })).toBe(false)
  expect(turnLineShown({ kind: 'thinking', since: null })).toBe(true)
})
