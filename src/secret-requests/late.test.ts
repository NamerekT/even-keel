import { describe, expect, it, vi } from 'vitest'
import { fail } from '../notice/notice.js'
import { LateAnswers, RETRY_MS, SETTLE_MS, type LateSession } from './late.js'
import type { SecretAnswer } from './requests.js'

const P = '11111111-1111-4111-8111-111111111111'
const GIVEN: SecretAnswer = {
  id: 'r1',
  caller: { project: P, task: null, chat: 'chat-1' },
  results: [{ name: 'photos-api-key', outcome: 'given', scope: 'chat' }],
  forPackage: false,
  held: true,
}

function bench(over: Partial<LateSession> = {}) {
  let now = 1_000_000
  const now0 = { turn: false, unclaimed: true }
  const session: LateSession = { sessionId: 's1', agent: 'codex', asking: false, secretsHeard: [], ...over }
  const sessions = new Map([['chat-1', session]])
  const goOn = vi.fn(async (_answer: SecretAnswer, _sessionId: string, _prompt: string) => true)
  const taken = vi.fn()
  const log = vi.fn()
  const late = new LateAnswers({
    session: (owner) => sessions.get(owner),
    midTurn: () => now0.turn,
    catchUp: async () => undefined,
    unclaimed: () => now0.unclaimed,
    taken,
    goOn,
    log,
    now: () => now,
  })
  /** Time passes and the waits are looked at again. */
  const pass = async (ms: number) => {
    now += ms
    await late.check()
  }
  return { late, session, sessions, goOn, taken, log, pass, facts: now0 }
}

describe('LateAnswers (BTN-2401)', () => {
  it('goes on at once with a session whose turn has ended, once, and says the answer came only now', async () => {
    const { late, goOn, taken, pass } = bench()
    await late.answered(GIVEN)
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(goOn).toHaveBeenCalledWith(GIVEN, 's1', expect.stringMatching(/only now[^]*The user gave the secret "photos-api-key"/))
    expect(taken).toHaveBeenCalledWith('r1')
    await pass(RETRY_MS)
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('tells a declined secret too', async () => {
    const { late, goOn } = bench()
    await late.answered({ ...GIVEN, results: [{ name: 'photos-api-key', outcome: 'declined' }] })
    expect(goOn.mock.calls[0]![2]).toContain('The user declined to give the secret "photos-api-key"')
  })

  it('leaves a Claude session alone: its background call brings the answer', async () => {
    const { late, goOn, pass } = bench({ agent: 'claude' })
    await late.answered(GIVEN)
    await pass(SETTLE_MS)
    expect(goOn).not.toHaveBeenCalled()
  })

  it('says nothing when the turn at work heard the answer from its call', async () => {
    const { late, session, goOn, pass, facts } = bench()
    facts.turn = true
    await late.answered(GIVEN)
    session.secretsHeard = [{ name: 'photos-api-key', at: '2026-01-01T10:00:00.000Z' }]
    await pass(1_000)
    facts.turn = false
    await pass(SETTLE_MS)
    expect(goOn).not.toHaveBeenCalled()
  })

  it('goes on when the turn ended in the same seconds without hearing the answer', async () => {
    const { late, goOn, pass, facts } = bench()
    facts.turn = true
    await late.answered(GIVEN)
    await pass(1_000)
    facts.turn = false
    await pass(1_000)
    expect(goOn).not.toHaveBeenCalled()
    await pass(SETTLE_MS)
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('does not take an earlier answer about the same name for this one', async () => {
    const { late, goOn } = bench({ secretsHeard: [{ name: 'photos-api-key', at: '2026-01-01T09:00:00.000Z' }] })
    await late.answered(GIVEN)
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('leaves a held call of a turn at work to an agent whose transcript does not show what it heard', async () => {
    const { late, session, goOn, pass, facts } = bench({ agent: 'opencode' })
    delete session.secretsHeard
    facts.turn = true
    await late.answered(GIVEN)
    facts.turn = false
    await pass(SETTLE_MS)
    expect(goOn).not.toHaveBeenCalled()
  })

  it('follows such an agent when no call was held, until a call takes the answer or the turn ends', async () => {
    for (const taken of [true, false]) {
      const { late, session, goOn, pass, facts } = bench({ agent: 'opencode' })
      delete session.secretsHeard
      facts.turn = true
      await late.answered({ ...GIVEN, held: false })
      facts.unclaimed = !taken
      await pass(1_000)
      facts.turn = false
      await pass(SETTLE_MS)
      expect(goOn).toHaveBeenCalledTimes(taken ? 0 : 1)
    }
  })

  it('waits while the session asks its user something else', async () => {
    const { late, session, goOn, pass } = bench({ asking: true })
    await late.answered(GIVEN)
    expect(goOn).not.toHaveBeenCalled()
    session.asking = false
    await pass(1_000)
    expect(goOn).toHaveBeenCalledTimes(1)
  })

  it('tries again later after a refusal, with one line in the log for the same reason', async () => {
    const { late, goOn, log, pass } = bench()
    goOn.mockRejectedValueOnce(fail('chats.busy', {})).mockRejectedValueOnce(fail('chats.busy', {}))
    await late.answered(GIVEN)
    await pass(1_000)
    expect(goOn).toHaveBeenCalledTimes(1)
    await pass(RETRY_MS)
    await pass(RETRY_MS)
    expect(goOn).toHaveBeenCalledTimes(3)
    expect(log.mock.calls.filter(([line]) => String(line).includes('waits'))).toHaveLength(1)
    await pass(RETRY_MS)
    expect(goOn).toHaveBeenCalledTimes(3)
  })

  it('gives up after three deliveries that did not reach the session and keeps the answer for its next call', async () => {
    const { late, goOn, taken, pass } = bench()
    goOn.mockResolvedValue(false)
    await late.answered(GIVEN)
    for (let i = 0; i < 5; i++) await pass(RETRY_MS)
    expect(goOn).toHaveBeenCalledTimes(3)
    expect(taken).not.toHaveBeenCalled()
  })

  it('forgets the answer once the session is gone or replaced', async () => {
    const { late, sessions, session, goOn, pass, facts } = bench()
    facts.turn = true
    await late.answered(GIVEN)
    sessions.set('chat-1', { ...session, sessionId: 's2' })
    facts.turn = false
    await pass(SETTLE_MS)
    sessions.set('chat-1', session)
    await pass(SETTLE_MS)
    expect(goOn).not.toHaveBeenCalled()
  })

  it('does not send twice while a delivery is under way', async () => {
    const { late, goOn, pass } = bench()
    let done!: (went: boolean) => void
    goOn.mockReturnValueOnce(new Promise((resolve) => (done = resolve)))
    const first = late.answered(GIVEN)
    await vi.waitFor(() => expect(goOn).toHaveBeenCalledTimes(1))
    await pass(RETRY_MS)
    done(true)
    await first
    expect(goOn).toHaveBeenCalledTimes(1)
  })
})
