import { describe, expect, it } from 'vitest'
import { turnPhase, turnSession, type TurnFacts } from './turnPhase.js'

const second = (value: number) => new Date(Date.UTC(2026, 0, 1, 12, 0, value)).toISOString()
const at = (value: number) => Date.parse(second(value))

const facts = (extra: Partial<TurnFacts> = {}): TurnFacts => ({
  working: true,
  turn: { startedAt: second(0), tool: null },
  lastReplyAt: second(0),
  answers: [],
  delivering: false,
  ...extra,
})

describe('turnPhase', () => {
  it('shows nothing for a session that is not working', () => {
    expect(turnPhase(facts({ working: false }), at(10))).toBeNull()
  })

  it('shows nothing without a turn and without an answer', () => {
    expect(turnPhase(facts({ turn: null, lastReplyAt: null }), at(10))).toBeNull()
  })

  it('thinks from the prompt of a turn nobody answered into', () => {
    expect(turnPhase(facts(), at(10))).toEqual({ kind: 'thinking', since: second(0) })
  })

  it('names the tool that runs', () => {
    expect(turnPhase(facts({ turn: { startedAt: second(0), tool: 'Bash npm test' } }), at(10))).toEqual({ kind: 'running', tool: 'Bash npm test', since: second(0) })
  })

  it('has no clock for a turn without a time', () => {
    expect(turnPhase(facts({ turn: { startedAt: '', tool: null } }), at(10))).toEqual({ kind: 'thinking', since: null })
  })

  it('delivers an answer sent after the last turn began, counting from the send', () => {
    expect(turnPhase(facts({ answers: [second(36)] }), at(40))).toEqual({ kind: 'delivering', since: second(36) })
  })

  it('does not show the tool of the turn before the answer', () => {
    expect(turnPhase(facts({ turn: { startedAt: second(0), tool: 'AskUserQuestion Which one?' }, answers: [second(36)] }), at(40))).toEqual({
      kind: 'delivering',
      since: second(36),
    })
  })

  it('delivers while the service says so, even once the transcript moved on', () => {
    expect(turnPhase(facts({ answers: [second(36)], delivering: true, turn: { startedAt: second(44), tool: null } }), at(45))).toEqual({
      kind: 'delivering',
      since: second(36),
    })
  })

  it('delivers to a session with no turn yet', () => {
    expect(turnPhase(facts({ turn: null, lastReplyAt: null, answers: [second(36)] }), at(40))).toEqual({ kind: 'delivering', since: second(36) })
  })

  it('says the session starts while its process is brought up for the answer, the lamp still the old turn\'s (BTN-2239)', () => {
    const starting = { starting: true, answers: [second(36)] }
    expect(turnPhase(facts(starting), at(40))).toEqual({ kind: 'starting', since: second(36) })
    expect(turnPhase(facts({ ...starting, working: false, turn: null, lastReplyAt: null }), at(40))).toEqual({ kind: 'starting', since: second(36) })
  })

  it('says no start once the answer has landed, nor of a start nobody\'s message made', () => {
    const turn = { startedAt: second(44), tool: null }
    expect(turnPhase(facts({ starting: true, answers: [second(36)], turn }), at(45))).toEqual({ kind: 'thinking', since: second(36) })
    expect(turnPhase(facts({ starting: true, working: false }), at(45))).toBeNull()
  })

  it('counts from the first of the moments one answer is known by', () => {
    expect(turnPhase(facts({ answers: [second(37), second(36)] }), at(40))).toEqual({ kind: 'delivering', since: second(36) })
  })

  it('thinks once the prompt of the answer is in the transcript, the clock running on from the send', () => {
    const turn = { startedAt: second(45), tool: null }
    expect(turnPhase(facts({ turn, lastReplyAt: second(45), answers: [second(36)] }), at(50))).toEqual({ kind: 'thinking', since: second(36) })
  })

  it('runs a tool of the answered turn with the clock from the send', () => {
    const turn = { startedAt: second(45), tool: 'Read a.ts' }
    expect(turnPhase(facts({ turn, lastReplyAt: second(45), answers: [second(36)] }), at(50))).toEqual({ kind: 'running', tool: 'Read a.ts', since: second(36) })
  })

  it('goes on with the asking turn once the answer to its question is in the transcript', () => {
    expect(turnPhase(facts({ lastReplyAt: second(44), answers: [second(36)] }), at(50))).toEqual({ kind: 'thinking', since: second(36) })
  })

  it('stops delivering an answer that never showed after three minutes', () => {
    expect(turnPhase(facts({ answers: [second(0)], turn: { startedAt: second(-60), tool: null } }), at(181))).toEqual({ kind: 'thinking', since: second(0) })
  })

  it('counts a later turn from its own prompt', () => {
    const turn = { startedAt: second(600), tool: null }
    expect(turnPhase(facts({ turn, lastReplyAt: second(600), answers: [second(36)] }), at(610))).toEqual({ kind: 'thinking', since: second(600) })
  })

  it('waits for the background command of an ended turn instead of thinking, the clock from the turn end (BTN-960)', () => {
    const background = { command: 'npm test', since: second(20) }
    expect(turnPhase(facts({ background }), at(40))).toEqual({ kind: 'background', command: 'npm test', since: second(20) })
    expect(turnPhase(facts({ background, turn: null }), at(40))).toEqual({ kind: 'background', command: 'npm test', since: second(20) })
  })

  it('delivers an answer before waiting for a background command', () => {
    expect(turnPhase(facts({ background: { command: null, since: null }, answers: [second(36)] }), at(40))).toEqual({ kind: 'delivering', since: second(36) })
  })

  it('says nothing once the turn is answered or ended, while the lamp still says "working"', () => {
    expect(turnPhase(facts({ turn: { startedAt: second(0), tool: null, answered: true } }), at(10))).toBeNull()
    expect(turnPhase(facts({ turn: { startedAt: second(0), tool: null, ended: true } }), at(10))).toBeNull()
  })

  it('thinks on when the user\'s message waits to be taken right after the answer', () => {
    const queued = [{ at: second(8), kind: 'prompt' as const, text: 'And the log?' }]
    expect(turnPhase(facts({ turn: { startedAt: second(0), tool: null, answered: true, queued } }), at(10))).toEqual({ kind: 'thinking', since: second(0) })
  })

  it('waits for the command of the feed as soon as the turn is answered, before the lamp tells of it', () => {
    const turn = { startedAt: second(0), tool: null, answered: true as const }
    const waits = { command: 'npm test', since: second(9) }
    expect(turnPhase(facts({ turn, waits }), at(10))).toEqual({ kind: 'background', ...waits })
    expect(turnPhase(facts({ waits }), at(10))).toEqual({ kind: 'thinking', since: second(0) })
  })

  it('counts a turn the command\'s end began from its own start, not from the message the turn before it took', () => {
    const turn = { startedAt: second(35), tool: null }
    expect(turnPhase(facts({ turn, answers: [second(2)], lastReplyAt: second(5) }), at(36))).toEqual({ kind: 'thinking', since: second(35) })
  })

  it('stops waiting for the command once its end has begun a turn, whatever the lamp still says', () => {
    const background = { command: 'npm test', since: second(20) }
    const turn = { startedAt: second(35), tool: null }
    expect(turnPhase(facts({ background, turn }), at(36))).toEqual({ kind: 'thinking', since: second(35) })
    expect(turnPhase(facts({ background, turn: { ...turn, answered: true } }), at(37))).toBeNull()
  })

  it('sleeps until the session\'s own alarm, and thinks once the alarm has begun a turn (BTN-2462)', () => {
    const wake = { at: second(600), since: second(20) }
    const over = { startedAt: second(0), tool: null, answered: true as const }
    expect(turnPhase(facts({ wake, turn: over }), at(40))).toEqual({ kind: 'asleep', at: second(600), since: null })
    expect(turnPhase(facts({ wake, turn: over, answers: [second(36)] }), at(40))).toEqual({ kind: 'delivering', since: second(36) })
    expect(turnPhase(facts({ wake, turn: { startedAt: second(601), tool: null } }), at(602))).toEqual({ kind: 'thinking', since: second(601) })
  })

  it('skips a moment that is not a time', () => {
    expect(turnPhase(facts({ answers: [''] }), at(10))).toEqual({ kind: 'thinking', since: second(0) })
  })
})

describe('turnSession', () => {
  const working = { lamp: 'working' as const }
  const idle = { lamp: 'waiting' as const }

  it("tells a task chat's working session", () => {
    expect(turnSession(working, undefined, false)).toBe(working)
  })

  it("tells a project chat's own working session, the window having no task chat (BTN-1427)", () => {
    expect(turnSession(undefined, working, false)).toBe(working)
  })

  it('tells nothing of a session that does not work', () => {
    expect(turnSession(idle, undefined, false)).toBeNull()
    expect(turnSession(undefined, idle, false)).toBeNull()
    expect(turnSession(undefined, undefined, false)).toBeNull()
  })

  it('tells nothing while a handover is shown', () => {
    expect(turnSession(working, undefined, true)).toBeNull()
  })
})
