import { describe, expect, it, vi } from 'vitest'
import { hubFolderWay } from '../account/sign-in-way.js'
import { SIGN_IN_CONTINUE, SignIns, type SignInSession } from '../sessions/signins.js'
import { errorV1 } from './errors-v2.js'
import { foldSession, type MessageRow, type PartRow } from './transcript.js'

const T0 = Date.parse('2026-12-30T10:00:00.000Z')
const refused = errorV1(
  { type: 'provider.auth', message: 'User not found.', status: 401, response: { body: '{"error":{"message":"User not found.","code":401}}' } },
  T0,
)

function row(id: string, offset: number, data: Record<string, unknown>): MessageRow {
  return { id, at: T0 + offset * 1000, data: JSON.stringify(data) }
}

function said(id: string, offset: number, text: string): [MessageRow, PartRow] {
  return [row(id, offset, { role: 'user' }), { id: `prt_${id}`, message: id, at: T0 + offset * 1000, data: JSON.stringify({ type: 'text', text }) }]
}

function answer(id: string, offset: number, more: Record<string, unknown>): MessageRow {
  return row(id, offset, { role: 'assistant', providerID: 'openrouter', modelID: 'demo/model', tokens: { input: 1 }, ...more })
}

describe("an OpenCode session whose key the provider refuses (BTN-2719)", () => {
  it('gets a card to replace the key, and the continue once after it', () => {
    const [first, firstText] = said('msg_01', 0, 'hello')
    const turns: { messages: MessageRow[]; parts: PartRow[] } = { messages: [first, answer('msg_02', 1, { error: refused })], parts: [firstText] }
    const view = (): SignInSession => {
      const { apiError } = foldSession(turns.messages, turns.parts)
      return { sessionId: 'ses_a', task: 'chat-1', agent: 'opencode', folder: 'demo', apiErrorKind: apiError?.kind ?? null, ...(apiError && { apiErrorAt: apiError.at }) }
    }
    const goOn = vi.fn(async (_session: SignInSession, _restart: boolean) => true)
    let now = T0 + 10_000
    const way = hubFolderWay({ apiKey: true, keyReplaceable: true })
    const waits = new SignIns({
      sessions: () => [view()],
      machineOf: () => undefined,
      folder: () => ({ signedIn: false, signingIn: false, ...(way !== undefined && { way }) }),
      goOn,
      changed: () => undefined,
      log: () => undefined,
      now: () => new Date(now),
    })
    expect(waits.cards()[0]).toMatchObject({ phase: 'out', way: 'key' })

    waits.arm('ses_a')
    waits.replaced(undefined, 'demo')
    expect(goOn).toHaveBeenCalledTimes(1)

    // The continue is a turn of its own: its prompt is in the database and no bubble of the feed.
    const [next, nextText] = said('msg_03', 11, SIGN_IN_CONTINUE)
    turns.messages.push(next)
    turns.parts.push(nextText)
    expect(foldSession(turns.messages, turns.parts).feed.filter((line) => line.kind === 'prompt')).toHaveLength(1)
    waits.check()

    // Refused again: a new card, and nothing more is sent by itself.
    turns.messages.push(answer('msg_04', 12, { error: refused }))
    now += 5_000
    waits.check()
    expect(goOn).toHaveBeenCalledTimes(1)
    expect(waits.cards()[0]).toMatchObject({ phase: 'out', way: 'key' })
  })
})
