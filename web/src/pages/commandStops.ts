import type { FeedLine, RunningCommand } from '../../../src/sessions/feed.js'
import type { TurnPhase } from './turnPhase.js'

/** The calls the page offers to stop (BTN-2129), by call id. */
export type StoppableCalls = ReadonlyMap<string, RunningCommand>

/**
 * A command the turn waits for runs while the turn goes: a turn that was cut off leaves its call without an end. One in
 * the background runs on between turns, while the session lives.
 */
export function runningNow(commands: readonly RunningCommand[] | undefined, session: { live: boolean; turning: boolean }): RunningCommand[] {
  if (!session.live) return []
  return (commands ?? []).filter((each) => each.background !== undefined || session.turning)
}

export function stoppableCalls(commands: readonly RunningCommand[] | undefined, session: { live: boolean; turning: boolean }): StoppableCalls {
  return new Map(runningNow(commands, session).filter((each) => each.noStop !== true).map((each) => [each.tool, each]))
}

type Doing = { kind: 'running'; tool: string } | { kind: 'background'; command: string | null } | { kind: Exclude<TurnPhase['kind'], 'running' | 'background'> }

/**
 * The call the turn line names, when it can be stopped: never another one that runs beside it. Its stop is in the turn
 * line alone, every other one's in its row (BTN-2143). `phase` is `null` when the line has nothing to say.
 */
export function turnCall(lines: readonly FeedLine[] | null | undefined, calls: StoppableCalls, phase: Doing | null): FeedLine | null {
  if (phase === null) return null
  if (phase.kind !== 'running' && phase.kind !== 'background') return null
  const inBackground = phase.kind === 'background'
  const open = (lines ?? []).filter((line) => line.kind === 'tool' && line.tool !== undefined && calls.has(line.tool) && (calls.get(line.tool)!.background !== undefined) === inBackground)
  if (phase.kind === 'running') return open.findLast((line) => line.text === phase.tool) ?? null
  if (phase.command === null) return open.length === 1 ? open[0]! : null
  const named = phase.command
  return open.findLast((line) => isNamed(line.detail ?? '', named)) ?? null
}

/** `named` is the command in one line, its end cut with "…" when it is long (`flatten` of `src/sessions/entry.ts`). */
function isNamed(command: string, named: string): boolean {
  const flat = command.replace(/\s+/g, ' ').trim()
  return flat === named || (named.endsWith('…') && flat.startsWith(named.slice(0, -1)))
}

/** What the session is told its stopped command was: the description the feed shows, else the command. */
export function commandTitle(line: FeedLine): string {
  return line.subject ?? line.detail ?? line.text
}

/** The command in one line the session started in the background last and that still runs; `null` — none. */
export function backgroundTitle(lines: readonly FeedLine[] | null | undefined, commands: readonly RunningCommand[] | undefined): string | null {
  const running = new Set((commands ?? []).filter((each) => each.background !== undefined).map((each) => each.tool))
  if (running.size === 0) return null
  const line = (lines ?? []).findLast((each) => each.kind === 'tool' && each.tool !== undefined && running.has(each.tool))
  return line === undefined ? null : (line.detail ?? line.text).replace(/\s+/g, ' ').trim()
}

/** The commands of a later read, or the ones at hand when nothing changed: the feed's rows draw again only on a change. */
export function keepCommands(now: RunningCommand[] | undefined, read: RunningCommand[] | undefined): RunningCommand[] | undefined {
  const same = now?.length === read?.length && (now ?? []).every((each, index) => each.tool === read![index]!.tool && each.background === read![index]!.background)
  return same ? now : read
}

/** The stops under way: one ends when its command is no longer among the running ones. */
export function stillStopping(stopping: ReadonlySet<string>, commands: readonly RunningCommand[] | undefined): ReadonlySet<string> {
  const left = [...stopping].filter((tool) => commands?.some((each) => each.tool === tool))
  return left.length === stopping.size ? stopping : new Set(left)
}
