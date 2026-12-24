import { describe, expect, it } from 'vitest'
import { mailMessage, type Mail } from './mail.js'
import { TranscriptFold } from './transcript.js'

const AT = '2026-01-01T12:00:00.000Z'
const ADDRESS = 'uds:/run/user/1000/cc-msg-0a1b.sock'
const OTHER = 'uds:/run/user/1000/cc-msg-9f8e.sock'
const TAIL = 'This came from another Claude session — not typed by your user, but very likely working on their behalf.'

const tagged = (body: string, name?: string) =>
  `<cross-session-message from="${ADDRESS}"${name === undefined ? '' : ` from-name="${name}"`} from-mode="prompting">\n${body}\n</cross-session-message>`
const wrapped = (body: string, name?: string) => `Another Claude session sent a message:\n${tagged(body, name)}\n\n${TAIL}`

const user = (content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', timestamp: AT, message: { role: 'user', content }, ...extra })
const between = (content: string, origin: Record<string, unknown>) => user(content, { isMeta: true, origin: { kind: 'peer', ...origin } })
const midTurn = (prompt: string, origin: Record<string, unknown>) =>
  JSON.stringify({ type: 'attachment', timestamp: AT, attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'peer', ...origin } } })
const send = (input: Record<string, unknown>, id = 'toolu_send') =>
  JSON.stringify({ type: 'assistant', timestamp: AT, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'SendMessage', input }] } })
/** The CLI's answer to a call as the transcript keeps it: JSON in the result's text, more of it in `toolUseResult`. */
const answered = (answer: Record<string, unknown>, kept?: Record<string, unknown>, id = 'toolu_send') =>
  user([{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: JSON.stringify(answer) }] }], { toolUseResult: kept })
const idle = (who: string) =>
  user(`[Cross-session idle notice] "${who}", which you asked to be notified about, is idle now — it finished a turn at 12:00. This is an automated notice from that session's harness, not a message from a person.`, { isMeta: true })

function read(lines: string[], whole = true) {
  const fold = new TranscriptFold(whole ? Infinity : undefined, whole)
  for (const line of lines) fold.push(line)
  return fold.summary().feed
}

describe('messages between sessions (BTN-2216)', () => {
  const origin = { from: ADDRESS, name: 'Layout polish', body: 'First line.\n\n- a **point**', msg_id: 'x1' }

  it('shows a message taken between turns by its sender and body, without the CLI’s words', () => {
    expect(read([between(wrapped(origin.body), origin)])).toEqual([{ at: AT, kind: 'peer', text: origin.body, peer: { way: 'from', name: 'Layout polish' } }])
  })

  it('shows a message taken mid-turn alike, marked as no turn of its own', () => {
    expect(read([user('ABC-1'), midTurn(wrapped(origin.body), origin)]).at(-1)).toEqual({ at: AT, kind: 'peer', text: origin.body, midTurn: true, peer: { way: 'from', name: 'Layout polish' } })
  })

  it('takes the wrapper off a message whose record has no body', () => {
    expect(read([between(wrapped('Hi there.', 'Docs'), { from: ADDRESS })])[0]).toMatchObject({ text: 'Hi there.', peer: { way: 'from', name: 'Docs' } })
    expect(read([midTurn(tagged('Hi there.'), { from: ADDRESS })])[0]).toMatchObject({ text: 'Hi there.' })
    expect(read([between(`Another Claude session sent a message:\nHi there.\n\n${TAIL}`, {})])[0]).toMatchObject({ text: 'Hi there.' })
  })

  it('leaves a sender without a name unnamed', () => {
    expect(read([between(wrapped('Hi.'), { from: 'unknown', body: 'Hi.' })])).toEqual([{ at: AT, kind: 'peer', text: 'Hi.', peer: { way: 'from' } }])
  })

  it('is one short line in a summary, and no prompt of the user', () => {
    const [line] = read([between(wrapped(origin.body), { ...origin, body: `a\n\nb ${'x'.repeat(900)}` })], false)
    expect(line?.kind).toBe('peer')
    expect(line?.text.startsWith('a b x')).toBe(true)
    expect(line?.text.length).toBe(500)
  })

  it('keeps Even Keel’s own message through the same channel the user’s', () => {
    const mail: Mail = { id: 7, task: 'ABC-1', sessionId: 's1', text: 'Use the other parser.', files: [], postedAt: AT, fate: 'delivered', event: 'inbox', reason: null, settledAt: null }
    const body = mailMessage([mail], 'inbox', 'en')
    const lines = read([between(wrapped(body), { from: 'unknown', body }), midTurn(wrapped(body), { from: 'unknown', body })])
    expect(lines).toEqual([{ at: AT, kind: 'prompt', text: 'Use the other parser.' }])
  })

  it('leaves out a subagent’s report, which comes under the same words', () => {
    expect(read([between('Another Claude session sent a message:\n<agent-message from="a1">done</agent-message>', { body: 'done' })])).toEqual([])
  })

  describe('a message this session sends', () => {
    it('names the session by the address its messages came from', () => {
      const line = read([between(wrapped('Hi.'), origin), send({ to: ADDRESS, summary: 'answer', message: 'Got it.\n\nThanks.' })]).at(-1)
      expect(line).toMatchObject({ kind: 'tool', tool: 'toolu_send', text: 'SendMessage Got it. Thanks.', peer: { way: 'to', name: 'Layout polish', message: 'Got it.\n\nThanks.' } })
    })

    it('leaves an unknown address unnamed until a message from it names it', () => {
      const lines = [send({ to: ADDRESS, message: 'Hello?' }), send({ to: OTHER, message: 'You too.' }, 'toolu_other')]
      expect(read(lines).map((line) => line.peer)).toEqual([{ way: 'to', message: 'Hello?' }, { way: 'to', message: 'You too.' }])
      expect(read([...lines, between(wrapped('Hi.'), origin)]).map((line) => line.peer?.name)).toEqual(['Layout polish', undefined, 'Layout polish'])
    })

    it('takes a session told by its name for one', () => {
      expect(read([send({ to: 'Docs', recipient_kind: 'session', message: 'Hi.' })])[0]?.peer).toEqual({ way: 'to', name: 'Docs', message: 'Hi.' })
    })

    it('is an ordinary call when it goes to the session’s own subagent', () => {
      const [line] = read([send({ to: 'a1b2c3', message: 'Go on.' })])
      expect(line?.peer).toBeUndefined()
      expect(line?.text).toBe('SendMessage a1b2c3')
    })
  })

  describe('a message sent by a plain name (BTN-2400)', () => {
    const byName = { to: 'Docs', message: 'Hi.\n\nBye.', summary: 'Greeting', type: 'message', recipient: 'Docs', recipient_kind: 'name', content: 'Hi.\n\nBye.' }
    const words = '“Greeting” → Docs (another Claude session on this machine; in that session\'s inbox, not yet read by its Claude — a [Cross-session delivery notice] follows if that session holds it)'
    const peer = { way: 'to', name: 'Docs', message: 'Hi.\n\nBye.' }

    it('is a session’s once the answer tells its message id', () => {
      const answer = { success: true, message: '“Greeting” → Docs', msg_id: '67c71548' }
      expect(read([send(byName), answered(answer)])).toEqual([expect.objectContaining({ kind: 'tool', tool: 'toolu_send', text: 'SendMessage Hi. Bye.', peer })])
    })

    it('is a session’s by the fields only the record keeps', () => {
      const kept = { success: true, message: 'sent', sentToSession: 'session_01' }
      expect(read([send(byName), answered({ success: true, message: 'sent' }, kept)])[0]?.peer).toEqual(peer)
    })

    it('is a session’s by the words of an answer without the fields', () => {
      expect(read([send(byName), answered({ success: true, message: words })])[0]?.peer).toEqual(peer)
    })

    it('is a session’s in a summary too, its message in one line', () => {
      expect(read([send(byName), answered({ success: true, message: words })], false)[0]).toMatchObject({ text: 'SendMessage Hi. Bye.', peer: { ...peer, message: 'Hi. Bye.' } })
    })

    it('stays an ordinary call until the answer comes', () => {
      expect(read([send(byName)])[0]?.peer).toBeUndefined()
    })

    it('stays an ordinary call when a subagent took it', () => {
      const lines = read([send(byName), answered({ success: true, message: 'Message queued for delivery to Docs at its next tool round.' })])
      expect(lines).toHaveLength(1)
      expect(lines[0]?.peer).toBeUndefined()
      expect(lines[0]?.text).toBe('SendMessage Docs')
    })

    it('is a failed call when nobody has the name', () => {
      const answer = { success: false, message: "No agent named 'Docs' is reachable.\nUse ListAgents to see everyone you can message." }
      const lines = read([send(byName), answered(answer, { ...answer, display: 'Not sent' })])
      expect(lines[0]?.peer).toBeUndefined()
      expect(lines[1]).toMatchObject({ kind: 'failed', tool: 'toolu_send', text: answer.message })
    })
  })

  it('marks a message to an address as failed when it was not delivered', () => {
    const lines = read([send({ to: ADDRESS, message: 'Hello?' }), answered({ success: false, message: 'No session listens there.' })])
    expect(lines).toMatchObject([{ kind: 'tool', peer: { way: 'to' } }, { kind: 'failed', tool: 'toolu_send', text: 'No session listens there.' }])
  })

  it('takes no other tool’s output for the answer to a message', () => {
    const run = JSON.stringify({ type: 'assistant', timestamp: AT, message: { id: 'm1', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_send', name: 'Bash', input: { command: 'cat x.json' } }] } })
    expect(read([run, answered({ success: false, message: 'x', msg_id: '1' })])).toHaveLength(1)
  })

  describe('an idle notice', () => {
    it('names the session by its address and holds none of the CLI’s words', () => {
      expect(read([between(wrapped('Hi.'), origin), idle(ADDRESS)]).at(-1)).toEqual({ at: AT, kind: 'peer', text: '', peer: { way: 'idle', name: 'Layout polish' } })
    })

    it('leaves an unknown address unnamed', () => {
      expect(read([idle(OTHER)])).toEqual([{ at: AT, kind: 'peer', text: '', peer: { way: 'idle' } }])
    })

    it('says nothing of a notice that no turn ended', () => {
      expect(read([user(`[Cross-session idle notice] No idle signal arrived from "${ADDRESS}" before the idle subscription expired.`, { isMeta: true })])).toEqual([])
    })

    it('is no notice when the user types the same words', () => {
      expect(read([user('[Cross-session idle notice] "a", which you asked to be notified about, is idle now')])[0]?.kind).toBe('prompt')
    })
  })
})
