import { mkdirSync, readFileSync } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { AgentEntry } from '../sessions/agents.js'
import { CLAUDE_COMPACTION_GAP } from '../stats/checkpoint.js'
import { writeAtomic } from '../storage/atomic.js'
import { JsonFolder } from '../storage/json-folder.js'
import { SCHEMA_VERSION } from '../storage/schema.js'
import { CODEX } from './name.js'
import { turnStartedAt } from './process.js'
import { compactionLimit } from './window.js'

/**
 * A Codex session Even Keel started. Codex has no list of its background sessions: each turn is a `codex exec`
 * process of its own, so Even Keel keeps the session (`state/codex/sessions/<id>.json`) and the `--json` output of
 * its last turn (`state/codex/turns/<name>-<ms>.jsonl`).
 */
export interface CodexSession {
  sessionId: string
  name: string
  cwd: string
  /** The key of the account folder it runs in. */
  account: string
  startedAt: number
  /** The process of the last turn. */
  pid: number
  /** The `--json` output of the last turn. */
  out: string
  /** The window it was started with (`window` of its launch profile); every later turn and fork keeps it. */
  contextWindow?: number
  /** OpenCode only: the major version of the CLI that ran the last turn; absent — 1.x, before BTN-2329. */
  major?: number
  stopped?: boolean
}

const TAIL_BYTES = 64 * 1024

export class TurnRegistry {
  private readonly sessionsDir: string
  private readonly turnsDir: string
  private readonly sessions: JsonFolder<CodexSession>

  constructor(dir: string) {
    this.sessionsDir = join(dir, 'sessions')
    this.turnsDir = join(dir, 'turns')
    this.sessions = new JsonFolder(this.sessionsDir, parseSession)
  }

  async list(account: string): Promise<CodexSession[]> {
    return this.sessions.all().filter((session) => session.account === account).map((session) => ({ ...session }))
  }

  /** The sessions of every account that are not stopped. */
  unfinished(): readonly Readonly<CodexSession>[] {
    return this.sessions.all().filter((session) => session.stopped !== true)
  }

  async get(sessionId: string): Promise<CodexSession | undefined> {
    if (!/^[\w-]+$/.test(sessionId)) return undefined
    return this.read(sessionId)
  }

  private read(sessionId: string): CodexSession | undefined {
    try {
      return parseSession(readFileSync(join(this.sessionsDir, `${sessionId}.json`), 'utf8'))
    } catch {
      return undefined
    }
  }

  save(session: CodexSession): void {
    mkdirSync(this.sessionsDir, { recursive: true })
    writeAtomic(join(this.sessionsDir, `${session.sessionId}.json`), `${JSON.stringify({ version: SCHEMA_VERSION, ...session }, null, 2)}\n`)
    this.sessions.forget(`${session.sessionId}.json`)
  }

  /** Drops the stop mark: the session rests between turns again, as its record was before the stop. */
  async unstop(sessionId: string): Promise<void> {
    const session = await this.get(sessionId)
    if (session?.stopped !== true) return
    const { stopped: _, ...kept } = session
    this.save(kept)
  }

  /** A new file for a turn's output. */
  turnFile(name: string, at: number): string {
    mkdirSync(this.turnsDir, { recursive: true })
    return join(this.turnsDir, `${name}-${at}.jsonl`)
  }

  /** The output files of the turns of `session`, oldest first: those of its name since it started (`turnFile`). */
  async turnFiles(session: Pick<CodexSession, 'name' | 'startedAt'>): Promise<string[]> {
    const names = await readdir(this.turnsDir).catch(() => [])
    return turnsOf(names, session).map((name) => join(this.turnsDir, name))
  }
}

/** The file names of `turnFiles`, oldest first. */
export function turnsOf(names: string[], { name, startedAt }: Pick<CodexSession, 'name' | 'startedAt'>): string[] {
  const own = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)\\.jsonl$`)
  return names
    .flatMap((file) => {
      const at = Number(own.exec(file)?.[1])
      return Number.isNaN(at) || at < startedAt ? [] : [{ file, at }]
    })
    .sort((a, b) => a.at - b.at)
    .map(({ file }) => file)
}

export function parseSession(raw: string): CodexSession | undefined {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  if (typeof value !== 'object' || value === null) return undefined
  const { sessionId, name, cwd, account, startedAt, pid, out, contextWindow, major, stopped } = value as Record<string, unknown>
  if (typeof sessionId !== 'string' || typeof name !== 'string' || typeof cwd !== 'string' || typeof account !== 'string') return undefined
  if (typeof startedAt !== 'number' || typeof pid !== 'number' || typeof out !== 'string') return undefined
  const positive = (number: unknown): number is number => Number.isSafeInteger(number) && (number as number) > 0
  return {
    sessionId, name, cwd, account, startedAt, pid, out,
    ...(positive(contextWindow) ? { contextWindow } : {}),
    ...(positive(major) ? { major } : {}),
    ...(stopped === true ? { stopped } : {}),
  }
}

/**
 * The session as the chain sees it: busy while its turn runs, resting and idle between turns, `cut` — its last turn's
 * process went before the turn's end (`cutShort`). OpenCode and Copilot keep their sessions the same way.
 */
export function entryOf(session: CodexSession, live: boolean, kind = CODEX, cut = false): AgentEntry {
  const { sessionId, name, cwd, account, startedAt } = session
  // OpenCode reserves the same 32k however large the window is (`windowConfig`); Codex has a ceiling of its own.
  const compactAtOf = (set: number) => (kind === CODEX ? compactionLimit(set) : set - CLAUDE_COMPACTION_GAP)
  const window = session.contextWindow === undefined ? {} : { contextWindow: session.contextWindow, compactAt: compactAtOf(session.contextWindow) }
  const entry: AgentEntry = { id: sessionId, sessionId, kind, name, cwd, account, startedAt, ...window }
  if (session.stopped === true) return { ...entry, state: 'stopped' }
  if (live) return { ...entry, pid: session.pid, processStartedAt: turnStartedAt(session.out) ?? startedAt, status: 'busy', state: 'working' }
  return { ...entry, status: 'idle', state: 'working', resting: true, ...(cut && { cutOff: true as const }) }
}

/**
 * The output of a turn whose process is gone stops short of the turn's end (BTN-1966): a restart of Even Keel killed
 * the turn with the service, or its process died. An empty output is a turn killed before its first event (BTN-1995):
 * a start that failed is never saved, and a CLI that fails on its own writes its error, not events, and stays as it is.
 */
export function cutShort(tail: string, ended: (stdout: string) => boolean): boolean {
  if (tail.trim() === '') return true
  return lastEvent(tail) !== undefined && !ended(tail)
}

/** The session's entry with its turn read: live, resting, or resting cut off. */
export async function listedEntry(session: CodexSession, live: (session: CodexSession) => Promise<boolean>, ended: (stdout: string) => boolean, kind: string): Promise<AgentEntry> {
  if (session.stopped === true) return entryOf(session, false, kind)
  if (await live(session)) return entryOf(session, true, kind)
  return entryOf(session, false, kind, cutShort(await outputTail(session.out), ended))
}

/** The thread a turn runs in, from the first event of `codex exec --json`. */
export function threadOf(stdout: string): string | undefined {
  for (const line of stdout.split('\n')) {
    const event = parse(line)
    if (event?.type === 'thread.started' && typeof event.thread_id === 'string') return event.thread_id
  }
  return undefined
}

/** The turn's last event says it is over. */
export function turnEnded(stdout: string): boolean {
  const type = lastEvent(stdout)?.type
  return type === 'turn.completed' || type === 'turn.failed'
}

/** stdout shares its file with stderr; only objects with an event type belong to the JSON stream. */
export function lastEvent(stdout: string): Record<string, unknown> | undefined {
  for (const line of stdout.split('\n').reverse()) {
    const event = parse(line)
    if (typeof event?.type === 'string') return event
  }
  return undefined
}

/** The last bytes of a turn's output: its end is all `turnEnded` needs. */
export async function outputTail(file: string): Promise<string> {
  let handle
  try {
    handle = await open(file, 'r')
  } catch {
    return ''
  }
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, TAIL_BYTES)
    const chunk = Buffer.alloc(length)
    await handle.read(chunk, 0, length, size - length)
    return chunk.toString('utf8')
  } finally {
    await handle.close()
  }
}

function parse(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
