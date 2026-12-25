import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { checkOutcome, type CallEnd, type Check, type CheckKind, type CheckOutcome } from '../../../src/sessions/checks.js'
import type { FeedLine, RunningCommand } from '../../../src/sessions/feed.js'
import { useLive } from '../live/context.js'
import { runningNow } from './commandStops.js'

/** What each shell command of a feed checks, by command, as the service read it (`/api/project/checks`, BTN-1304). */
export type FeedChecks = Readonly<Record<string, Check>>

/** One run of one kind of check: a command of two kinds (`tsc && vitest`) is a run of each. */
export interface CheckRun {
  /** The call's id: the feed scrolls to it. */
  tool: string
  at: string
  /** The call's whole command: the key of its usual time. */
  command: string
  /** What of the command ran this kind, each run once (BTN-2506); the whole command where the service told none. */
  shown: string[]
  kind: CheckKind
  outcome: CheckOutcome
  took?: number
  tail?: string
}

/** The runs of one kind over the session, oldest first. */
export interface CheckBlock {
  kind: CheckKind
  runs: CheckRun[]
  last: CheckRun
}

const NONE: FeedChecks = {}

/** The feed's checks for its calls: only a check call shows its time (BTN-2080). */
export const ChecksContext = createContext<FeedChecks>(NONE)

export function useChecks(): FeedChecks {
  return useContext(ChecksContext)
}

/** The call is a check the service knows: the checks tab lists it. */
export function isCheckCall(checks: FeedChecks, line: FeedLine): boolean {
  return line.detail !== undefined && checks[line.detail] !== undefined
}

/** What tells a call with no end yet from one whose end never came. */
export interface RunsNow {
  live: boolean
  /** The turn goes on: the commands it waits for run. */
  turning: boolean
  /** The text of the turn's call, `null` — none. */
  call: string | null
  /** The commands that run (`Feed.commands`); absent — the agent's transcript does not tell them. */
  commands?: readonly RunningCommand[] | undefined
}

/** The feed's calls that run now, by call id (BTN-2417). Where the transcript tells no commands, only the turn's last call. */
function runningCalls(lines: readonly FeedLine[], { live, turning, call, commands }: RunsNow): ReadonlySet<string> {
  if (commands !== undefined) return new Set(runningNow(commands, { live, turning }).map((each) => each.tool))
  const last = lines.findLast((line) => line.kind === 'tool')
  return new Set(live && last?.tool !== undefined && last.text === call ? [last.tool] : [])
}

function shownRuns({ parts }: Check, kind: CheckKind, command: string): string[] {
  const texts = new Set(parts.flatMap((part) => (part.kind === kind && part.text !== undefined ? [part.text] : [])))
  return texts.size === 0 ? [command] : [...texts]
}

/**
 * The check runs of a feed's shell calls. A call with no end that does not run (`runningCalls`) never got one: its outcome
 * is unknown. A call read before calls kept their end takes it from its failed line, or from its time alone. A run the
 * user stopped (BTN-2129) told nothing of what it checks.
 */
export function checkRuns(lines: readonly FeedLine[], checks: FeedChecks, now: RunsNow): CheckRun[] {
  const running = runningCalls(lines, now)
  const failures = new Map(lines.flatMap((line) => (line.kind === 'failed' && line.tool !== undefined ? [[line.tool, line.text] as const] : [])))
  const stopped = new Set(lines.flatMap((line) => (line.kind === 'stopped' ? [line.tool] : [])))
  return lines.flatMap((line) => {
    if (line.kind !== 'tool' || line.detail === undefined || line.tool === undefined) return []
    const check = checks[line.detail]
    if (check === undefined) return []
    const failure = failures.get(line.tool)
    const ended: CallEnd | undefined = line.ended ?? (failure !== undefined ? { failed: true, tail: failure } : line.took === undefined ? undefined : { failed: false })
    const outcomeOf = (kind: CheckKind): CheckOutcome => {
      if (stopped.has(line.tool)) return 'stopped'
      const outcome = checkOutcome(check, kind, ended)
      return outcome === 'running' && !running.has(line.tool!) ? 'unknown' : outcome
    }
    return check.kinds.map((kind): CheckRun => ({
      tool: line.tool!,
      at: line.at,
      command: line.detail!,
      shown: shownRuns(check, kind, line.detail!),
      kind,
      outcome: outcomeOf(kind),
      ...(line.took === undefined ? {} : { took: line.took }),
      ...(ended?.tail === undefined ? {} : { tail: ended.tail }),
    }))
  })
}

/** A block a kind: the failed ones first, then the running ones, then in the order the session first ran them. */
export function checkBlocks(runs: readonly CheckRun[]): CheckBlock[] {
  const byKind = new Map<CheckKind, CheckRun[]>()
  for (const run of runs) byKind.set(run.kind, [...(byKind.get(run.kind) ?? []), run])
  const blocks = [...byKind].map(([kind, kindRuns]): CheckBlock => ({ kind, runs: kindRuns, last: kindRuns.at(-1)! }))
  const rank = (block: CheckBlock) => (block.last.outcome === 'failed' ? 0 : block.last.outcome === 'running' ? 1 : 2)
  return blocks.map((block, index) => ({ block, index })).sort((a, b) => rank(a.block) - rank(b.block) || a.index - b.index).map(({ block }) => block)
}

/**
 * The checks of the shell commands of `lines`, asked of the service as the set of commands grows; the feed of a session
 * outside a project asks nothing.
 */
export function useFeedChecks(project: string | undefined, lines: readonly FeedLine[] | null | undefined): FeedChecks {
  const { read } = useLive()
  const [checks, setChecks] = useState<FeedChecks>(NONE)
  const commands = useMemo(() => [...new Set((lines ?? []).flatMap((line) => (line.kind === 'tool' && line.detail !== undefined ? [line.detail] : [])))], [lines])
  const key = commands.join('\n')
  useEffect(() => setChecks(NONE), [project])
  useEffect(() => {
    if (project === undefined || commands.length === 0) return
    let alive = true
    read<FeedChecks>('project/checks', { project, commands }).then((found) => alive && setChecks(found), () => {})
    return () => {
      alive = false
    }
  }, [project, key])
  return checks
}

/**
 * `lines` with the ends a later read gave for calls they hold (`Feed.ended`, by call id); the same array when none is new.
 * An end may come twice: Copilot tells of it first, and its output comes with a later read.
 */
export function withEnded(lines: FeedLine[], ended: Readonly<Record<string, CallEnd>> | undefined): FeedLine[] {
  if (ended === undefined) return lines
  let changed = false
  const next = lines.map((line) => {
    const end = line.kind === 'tool' && line.tool !== undefined ? ended[line.tool] : undefined
    if (end === undefined || (line.ended !== undefined && (line.ended.tail !== undefined || end.tail === undefined))) return line
    changed = true
    return { ...line, ended: end }
  })
  return changed ? next : lines
}
