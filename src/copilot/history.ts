import { transcriptFolds } from '../sessions/fold-cache.js'
import type { DeliveredMail } from '../sessions/mail.js'
import type { SubagentFeed, TranscriptSummary } from '../sessions/transcript.js'
import { eventsFile } from './home.js'
import { CopilotFold, startedAgent, withMail } from './transcript.js'

/** The feed a session's record keeps. */
export const HISTORY_FEED = 5_000

/**
 * A session's `events.jsonl` read through `transcriptFolds` (BTN-1927), as Claude's transcripts are: a fold per kind kept
 * between reads, so a read folds only the lines written since the last one and readers at the same time wait for one
 * read. `undefined` — the folder has no events of the session.
 */
export function readCopilotRecord(dir: string, sessionId: string): Promise<TranscriptSummary | undefined> {
  return fold(dir, sessionId, 'record', () => new CopilotFold(HISTORY_FEED))
}

/**
 * The logbook's whole feed. The fold is kept without the chat's delivered messages, which change between reads, and
 * `withMail` puts them in afterwards where a fold given them would.
 */
export async function readCopilotFeed(dir: string, sessionId: string, mail: DeliveredMail[] = [], results = false): Promise<TranscriptSummary | undefined> {
  const folded = await fold(dir, sessionId, results ? 'feed+results' : 'feed', () => {
    const each = new CopilotFold(Infinity, true, [], { results })
    return { push: (line: string) => each.push(line), summary: () => ({ summary: each.summary(), seen: each.mailIds() }) }
  })
  return folded === undefined ? undefined : { ...folded.summary, feed: withMail(folded.summary.feed, folded.seen, mail) }
}

/**
 * The subagents of a session, as `foldSubagents` finds them: their list is a fold of its own, each subagent's lines
 * another, so a subagent started later costs one pass and the rest only the tail.
 */
export async function readCopilotSubagents(dir: string, sessionId: string, results: boolean): Promise<SubagentFeed[]> {
  const started = (await fold(dir, sessionId, 'subagents', () => new StartedFold())) ?? []
  const suffix = results ? '+results' : ''
  return Promise.all(
    started.map(async (agent) => {
      const summary = await fold(dir, sessionId, `agent${suffix}:${agent.id}`, () => new CopilotFold(Infinity, true, [], { results, agent: agent.id }))
      return { ...agent, lines: summary?.feed ?? [] }
    }),
  )
}

function fold<S>(dir: string, sessionId: string, kind: string, make: () => { push(line: string): void; summary(): S }): Promise<S | undefined> {
  return transcriptFolds.summary(eventsFile(dir, sessionId), `copilot:${kind}`, make).catch(() => undefined)
}

/** The `subagent.started` events in order, each `agentId` once, as `foldSubagents` reads them. */
class StartedFold {
  private readonly found: SubagentFeed[] = []

  push(text: string): void {
    const agent = startedAgent(text)
    if (agent !== undefined && !this.found.some((each) => each.id === agent.id)) this.found.push(agent)
  }

  summary(): SubagentFeed[] {
    return this.found.map((agent) => ({ ...agent, lines: [] }))
  }
}
