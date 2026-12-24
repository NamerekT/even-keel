import { describe, expect, it } from 'vitest'
import { ABC } from '../storage/database.fixture.js'
import type { SessionView } from '../state.js'
import { FAR, setup, view } from './chats.fixture.js'
import { roomFor } from './model.js'

const at = (minute: number) => new Date(Date.parse('2026-11-18T10:00:00.000Z') + minute * 60_000).toISOString()
const warm = (minutes: number): SessionView['cache'] => ({ ttl: '1h', until: at(minutes) })
const answered = (minute: number): SessionView['feed'] => [{ at: at(minute), kind: 'text', text: 'Done.' }]
const stops = (calls: Array<[string, ...unknown[]]>) => calls.filter(([name]) => name === 'stop').map(([, chat]) => chat)

describe('roomFor (BTN-1653)', () => {
  it('names the longest idle chats over the ceiling, never one that works, waits or starts', () => {
    const live = [
      { id: 'a', state: 'answered' as const, lastAt: at(5) },
      { id: 'b', state: 'working' as const, lastAt: at(1) },
      { id: 'c', state: 'cold' as const, lastAt: at(3) },
    ]
    expect(roomFor(live, 4)).toEqual([])
    expect(roomFor(live, 3)).toEqual(['c'])
    expect(roomFor(live, 2)).toEqual(['c', 'a'])
    expect(roomFor(live, 1)).toEqual(['c', 'a'])
    expect(roomFor([{ id: 'w', state: 'waiting', lastAt: at(0) }, { id: 's', state: 'starting', lastAt: at(0) }], 1)).toEqual([])
  })

  it('never names a chat whose message has no answer yet, whatever its state (EKR-257)', () => {
    const live = [
      { id: 'a', state: 'answered' as const, lastAt: at(1), unanswered: true },
      { id: 'e', state: 'error' as const, lastAt: at(2), unanswered: true },
      { id: 'b', state: 'answered' as const, lastAt: at(3), unanswered: false },
    ]
    expect(roomFor(live, 1)).toEqual(['b'])
  })
})

describe('ProjectChats: idle sessions (BTN-1653)', { timeout: 120_000 }, () => {
  it('stops the session of a chat whose cache went cold, keeps the chat active and resumes it with the next message', async () => {
    const { chats, calls, sessions, close, tick } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      sessions.push(view(id, `session-${id}`, { lastActivityAt: at(1), cache: warm(56) }))
      tick(30 * 60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([])
      tick(30 * 60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([id])
      expect(chats.list(ABC)).toEqual([expect.objectContaining({ id, state: 'cold' })])
      tick(60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([id])
      sessions[0] = { ...sessions[0]!, lamp: 'finished' }
      tick(5 * 60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([id])
      await chats.send(id, { text: 'And the tests?', files: [] })
      expect(calls.at(-1)).toEqual(['send', ABC, id, expect.objectContaining({ prompt: 'And the tests?\n' })])
    } finally {
      await close()
    }
  })

  it('tries no stop of a cold chat while its machine is off the link and stops it once the machine is back (BTN-2002)', async () => {
    const { chats, calls, sessions, switches, logged, close, tick } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Why is the build slow?', files: [] })
      sessions.push(view(id, `session-${id}`, { lastActivityAt: at(1), cache: warm(5) }))
      tick(60 * 60_000)
      switches.offline = true
      for (let minute = 0; minute < 5; minute++) {
        await chats.sweep()
        tick(60_000)
      }
      expect(stops(calls)).toEqual([])
      expect(logged.filter((line) => line.includes('was not stopped'))).toEqual([])
      switches.offline = false
      await chats.sweep()
      expect(stops(calls)).toEqual([id])
      expect(logged.filter((line) => line.includes(`${id}: the session session-${id} stopped: its cache went cold`))).toHaveLength(1)
    } finally {
      await close()
    }
  })

  it('leaves a cold chat that works or waits on a question', async () => {
    const { chats, calls, sessions, close, tick } = await setup()
    try {
      const working = await chats.create(ABC, { account: 'global', model: null, effort: null })
      const asking = await chats.create(ABC, { account: 'global', model: null, effort: null })
      for (const { id } of [working, asking]) await chats.send(id, { text: 'Hello', files: [] })
      sessions.push(view(working.id, `session-${working.id}`, { lamp: 'working', cache: warm(5) }))
      sessions.push(view(asking.id, `session-${asking.id}`, { asking: true, cache: warm(5) }))
      tick(60 * 60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([])
    } finally {
      await close()
    }
  })

  it('leaves a chat whose turn a restart broke off, however cold its cache: its Continue needs the session (EKR-192)', async () => {
    const { chats, calls, sessions, close, tick } = await setup()
    try {
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Run the build', files: [] })
      sessions.push(view(id, `session-${id}`, { agent: 'codex', cutOff: true, lastActivityAt: at(0) }))
      tick(60 * 60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([])
      expect(chats.list(ABC)).toEqual([expect.objectContaining({ id, state: 'waiting', cutOff: true })])
    } finally {
      await close()
    }
  })

  it('leaves a chat with an open card, its turn over: neither the cold cache nor the ceiling stops it (BTN-2397)', async () => {
    const { chats, calls, sessions, cardsAsked, switches, close, tick } = await setup()
    try {
      switches.ceiling = 1
      const asking = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(asking.id, { text: 'Check the weather service', files: [] })
      sessions.push(view(asking.id, `session-${asking.id}`, { lastActivityAt: at(0), cache: warm(5) }))
      cardsAsked.add(asking.id)
      const other = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(other.id, { text: 'Hello', files: [] })
      tick(60 * 60_000)
      await chats.sweep()
      expect(stops(calls)).toEqual([])
      expect(chats.list(ABC)).toContainEqual(expect.objectContaining({ id: asking.id, state: 'waiting' }))
      cardsAsked.delete(asking.id)
      await chats.sweep()
      expect(stops(calls)).toEqual([asking.id])
    } finally {
      await close()
    }
  })

  it("stops the machine's longest idle chat for a new one over the ceiling, never one that works", async () => {
    const { chats, calls, sessions, logged, close, tick } = await setup()
    try {
      const ids: string[] = []
      for (const minute of [0, 1, 2]) {
        const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
        await chats.send(id, { text: `Question ${minute}`, files: [] })
        ids.push(id)
        tick(60_000)
      }
      const far = await chats.create(ABC, { account: 'global', model: null, effort: null }, FAR)
      await chats.send(far.id, { text: 'Elsewhere', files: [] })
      sessions.push(view(ids[0]!, `session-${ids[0]}`, { lamp: 'working', lastActivityAt: at(0), cache: warm(60) }))
      sessions.push(view(ids[1]!, `session-${ids[1]}`, { feed: answered(1), lastActivityAt: at(1), cache: warm(60) }))
      sessions.push(view(ids[2]!, `session-${ids[2]}`, { feed: answered(2), lastActivityAt: at(2), cache: warm(60) }))
      sessions.push(view(far.id, `session-${far.id}`, { lastActivityAt: at(0), cache: warm(60) }))
      expect(stops(calls)).toEqual([])
      const fourth = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(fourth.id, { text: 'One more', files: [] })
      expect(stops(calls)).toEqual([ids[1]])
      expect(calls.findIndex(([name]) => name === 'stop')).toBeLessThan(calls.findIndex(([name, , , chat]) => name === 'launch' && chat === fourth.id))
      expect(logged.some((line) => line.includes(ids[1]!) && line.includes('ceiling'))).toBe(true)
      expect(chats.list(ABC).map((card) => card.id).sort()).toEqual([...ids, far.id, fourth.id].sort())
    } finally {
      await close()
    }
  })

  it('makes room before a stopped session is resumed, but not for a message into a live one', async () => {
    const { chats, calls, sessions, switches, close, tick } = await setup()
    try {
      switches.ceiling = 1
      const first = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(first.id, { text: 'Hello', files: [] })
      tick(60_000)
      const second = await chats.create(ABC, { account: 'global', model: null, effort: null })
      sessions.push(view(first.id, `session-${first.id}`, { feed: answered(0), lastActivityAt: at(0), cache: warm(60) }))
      await chats.send(second.id, { text: 'Hello', files: [] })
      expect(stops(calls)).toEqual([first.id])
      sessions.push(view(second.id, `session-${second.id}`, { feed: answered(1), lastActivityAt: at(1), cache: warm(60) }))
      await chats.send(second.id, { text: 'Again', files: [] })
      expect(stops(calls)).toEqual([first.id])
      sessions[0] = { ...sessions[0]!, lamp: 'finished' }
      tick(5 * 60_000)
      await chats.send(first.id, { text: 'Back', files: [] })
      expect(stops(calls)).toEqual([first.id, second.id])
    } finally {
      await close()
    }
  })

  it('leaves a chat whose session is up but has not begun its first turn, and stops it once answered (EKR-257)', async () => {
    const { chats, calls, sessions, switches, close, tick } = await setup()
    try {
      switches.ceiling = 1
      const first = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(first.id, { text: 'Hello', files: [] })
      sessions.push(view(first.id, `session-${first.id}`, { lastActivityAt: null, contextTokens: 0 }))
      tick(12_000)
      const second = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(second.id, { text: 'Hello', files: [] })
      expect(stops(calls)).toEqual([])
      sessions[0] = { ...sessions[0]!, feed: answered(1), lastActivityAt: at(1), cache: warm(60) }
      const third = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(third.id, { text: 'Hello', files: [] })
      expect(stops(calls)).toEqual([first.id])
    } finally {
      await close()
    }
  })

  it('leaves a cold chat while a message is on its way into it and until its turn begins (EKR-257)', async () => {
    const { chats, deps, calls, sessions, switches, close, tick } = await setup()
    try {
      switches.ceiling = 1
      const { id } = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(id, { text: 'Hello', files: [] })
      sessions.push(view(id, `session-${id}`, { feed: answered(1), lastActivityAt: at(1), cache: warm(5) }))
      tick(60 * 60_000)
      const services = deps.services
      let deliver = () => {}
      const held = new Promise<void>((resolve) => (deliver = resolve))
      deps.services = (machine) => {
        const real = services(machine)
        return real && { ...real, chats: { ...real.chats, send: async (...args) => held.then(() => real.chats.send(...args)) } }
      }
      const sent = chats.send(id, { text: 'And the tests?', files: [] })
      await new Promise((resolve) => setTimeout(resolve, 20))
      await chats.sweep()
      const other = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(other.id, { text: 'Hello', files: [] })
      expect(stops(calls)).toEqual([])
      deliver()
      expect(await sent).toMatchObject({ state: 'working', last: { from: 'user', text: 'And the tests?' } })
      await chats.sweep()
      expect(stops(calls)).toEqual([])
      expect(chats.list(ABC).find((card) => card.id === id)?.last?.text).toBe('And the tests?')
    } finally {
      await close()
    }
  })

  it('starts a chat over the ceiling when every live one works, and when a stop fails', async () => {
    const { chats, calls, sessions, switches, logged, close } = await setup()
    try {
      switches.ceiling = 1
      const busy = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(busy.id, { text: 'Hello', files: [] })
      sessions.push(view(busy.id, `session-${busy.id}`, { lamp: 'working' }))
      const next = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(next.id, { text: 'Hello', files: [] })
      expect(stops(calls)).toEqual([])
      sessions[0] = { ...sessions[0]!, lamp: 'waiting', feed: answered(0), cache: warm(60) }
      sessions.push(view(next.id, `session-${next.id}`, { feed: answered(1), lastActivityAt: at(1), cache: warm(60) }))
      switches.stopFails = true
      const third = await chats.create(ABC, { account: 'global', model: null, effort: null })
      await chats.send(third.id, { text: 'Hello', files: [] })
      expect(stops(calls)).toEqual([busy.id, next.id])
      expect(calls.at(-1)).toEqual(['launch', ABC, expect.any(String), third.id, expect.anything()])
      expect(logged.filter((line) => line.includes('was not stopped'))).toHaveLength(2)
    } finally {
      await close()
    }
  })
})
