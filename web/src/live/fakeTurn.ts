import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'

/** How long the scripted turn runs, from the send to its last text. */
export const TURN_MS = 13_000

/** A step of the turn: the lines it writes, the call it leaves running and the call it ends. */
interface Step {
  at: number
  lines?: (at: string, id: string) => FeedLine[]
  /** The running call, `null` — the session thinks; absent — as before. */
  tool?: string | null
  /** The call whose running time is known from this step on. */
  ended?: { call: string; took: number }
  end?: true
}

const ANSWER = [
  'The step that waits is **the port check**: it asks for `127.0.0.1:4747`, which another run still holds.',
  'What happens on each run:',
  '1. the first run opens the port and starts the page;\n2. the second one finds it taken and waits for its turn;\n3. after 90 seconds it gives up, and that is the timeout in the log.',
  'Two ways out: give each run a port of its own, or let the second one wait for the first to end. I would take the first: it needs one line in the config.',
].join('\n\n')

const STEPS: Step[] = [
  { at: 1_200, tool: null },
  { at: 3_000, lines: (at) => [{ at, kind: 'text', text: 'Reading the log of the last run first.' }] },
  { at: 4_000, lines: (at, id) => [{ at, kind: 'tool', tool: `${id}-read`, name: 'Read', subject: 'logs/run-42.log', text: 'Read logs/run-42.log' }] },
  { at: 5_200, lines: (at, id) => [{ at, kind: 'tool', tool: `${id}-search`, name: 'Grep', subject: 'EADDRINUSE', text: 'Grep EADDRINUSE', hits: { files: 2, matches: 5 } }] },
  {
    at: 6_500,
    tool: 'Bash Run the chain tests',
    lines: (at, id) => [{ at, kind: 'tool', tool: `${id}-tests`, name: 'Bash', subject: 'Run the chain tests', text: 'Bash Run the chain tests', detail: 'npx vitest run src/chain' }],
  },
  { at: 10_000, tool: null, ended: { call: 'tests', took: 3_500 } },
  { at: TURN_MS, end: true, lines: (at) => [{ at, kind: 'text', text: ANSWER }] },
]

interface Session {
  lines: FeedLine[]
  turn: Turn | null
  took: Record<string, number>
  timers: ReturnType<typeof setTimeout>[]
}

/**
 * `?chats=live`: a message to a project chat runs a whole turn in its transcript — the message lands, the session thinks,
 * writes a text, makes calls, one of them runs for a while, and ends with an answer. A message during the turn lands
 * and starts the script again.
 */
export class FakeTurns {
  private readonly sessions = new Map<string, Session>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private sent = 0

  /** Every line the turns of the session have written so far, and its turn now. */
  read(sessionId: string): Pick<Session, 'lines' | 'turn' | 'took'> {
    const found = this.sessions.get(sessionId)
    return { lines: [...(found?.lines ?? [])], turn: found?.turn ?? null, took: { ...found?.took } }
  }

  /** Calls `listener` when the session's transcript grows, as the service's word about its file does. */
  on(sessionId: string, listener: () => void): () => void {
    const heard = this.listeners.get(sessionId) ?? new Set()
    this.listeners.set(sessionId, heard.add(listener))
    return () => heard.delete(listener)
  }

  send(sessionId: string, text: string, files: string[]): void {
    const session = this.sessions.get(sessionId) ?? { lines: [], turn: null, took: {}, timers: [] }
    this.sessions.set(sessionId, session)
    session.timers.forEach(clearTimeout)
    const id = `turn-${++this.sent}`
    const inbox = files.map((name) => `C:\\repos\\example-project\\.temp\\inbox\\${name}`)
    session.timers = STEPS.map((step, index) =>
      setTimeout(() => {
        const at = new Date().toISOString()
        if (index === 0) {
          session.lines.push({ at, kind: 'prompt', text, ...(inbox.length > 0 && { files: inbox }) })
          session.turn = { startedAt: at, tool: null }
        }
        session.lines.push(...(step.lines?.(at, id) ?? []))
        if (step.tool !== undefined && session.turn !== null) session.turn = { ...session.turn, tool: step.tool }
        if (step.ended !== undefined) session.took[`${id}-${step.ended.call}`] = step.ended.took
        if (step.end) session.turn = null
        this.listeners.get(sessionId)?.forEach((listener) => listener())
      }, step.at),
    )
  }
}
