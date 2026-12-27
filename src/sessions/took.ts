import type { Feed, FeedLine, TranscriptSummary } from './feed.js'

/**
 * How far a call's line may stand before the moment its run began: Copilot's line is the model's request, the run is
 * its own later event. A call that ended so much before the reader's last line was over before the reader got it.
 */
const LATE_SLACK_MS = 5 * 60_000

/** The ms between two moments of a transcript; `undefined` when either is not a time or the end comes first. */
export function tookOf(from: string, to: string): number | undefined {
  const took = Date.parse(to) - Date.parse(from)
  return Number.isFinite(took) && took >= 0 ? took : undefined
}

/** The lines of a whole feed from `after` on, with the times of earlier calls the reader may have got still running. */
export function feedFrom(lines: FeedLine[], after: number): Pick<Feed, 'lines' | 'took' | 'ended' | 'peers' | 'edits'> {
  const took = lateTook(lines, after)
  const ended = took === undefined ? undefined : lateFacts(lines, after, took, 'ended')
  const peers = took === undefined ? undefined : lateFacts(lines, after, took, 'peer')
  const edits = took === undefined ? undefined : lateFacts(lines, after, took, 'edit')
  return { lines: lines.slice(after), ...(took === undefined ? {} : { took }), ...(ended === undefined ? {} : { ended }), ...(peers === undefined ? {} : { peers }), ...(edits === undefined ? {} : { edits }) }
}

/** A whole summary's feed from line `after` on, with its last turn and the session's working folder. */
export function summaryFeed(summary: Pick<TranscriptSummary, 'feed' | 'turn' | 'workdir' | 'commands'>, after: number): Feed {
  return {
    ...feedFrom(summary.feed, after),
    turn: summary.turn,
    ...(summary.workdir === null || summary.workdir === '' ? {} : { workdir: summary.workdir }),
    ...(summary.commands === undefined ? {} : { commands: summary.commands }),
  }
}

/** `ended` (BTN-1304), `peer` (BTN-2400) or `edit` of the late calls `took` names: what a call's result tells comes with its time. */
function lateFacts<K extends 'ended' | 'peer' | 'edit'>(lines: readonly FeedLine[], after: number, took: Record<string, number>, key: K): Record<string, NonNullable<FeedLine[K]>> | undefined {
  const facts: Record<string, NonNullable<FeedLine[K]>> = {}
  for (const line of lines.slice(0, Math.max(0, after))) {
    const fact = line[key]
    if (line.tool !== undefined && fact != null && took[line.tool] !== undefined) facts[line.tool] = fact
  }
  return Object.keys(facts).length === 0 ? undefined : facts
}

/**
 * `took` of the calls before line `after` that ended no earlier than the latest of those lines, less a slack: a reader
 * holding the lines up to `after` read them while such a call could still run, and its line came without a time. A call
 * ended long before had its time when the reader got its line. `undefined` — no such call.
 */
export function lateTook(lines: readonly FeedLine[], after: number): Record<string, number> | undefined {
  const before = lines.slice(0, Math.max(0, after))
  const latest = before.reduce<number | null>((most, line) => {
    const at = Date.parse(line.at)
    return Number.isFinite(at) && (most === null || at > most) ? at : most
  }, null)
  const late: Record<string, number> = {}
  for (const line of before) {
    if (line.kind !== 'tool' || line.took === undefined || line.tool === undefined) continue
    const start = Date.parse(line.at)
    if (latest !== null && Number.isFinite(start) && start + line.took < latest - LATE_SLACK_MS) continue
    late[line.tool] = line.took
  }
  return Object.keys(late).length === 0 ? undefined : late
}
