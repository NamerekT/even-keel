import type { FeedLine } from '../../../src/sessions/transcript.js'
import { isReply } from './sentLines.js'
import type { FeedEntry } from './toolGroups.js'

/** A text the agent wrote to the user: not a question's card and not the files it sent. */
export function isAgentText(entry: FeedEntry): boolean {
  return entry.kind === 'line' && entry.line.kind === 'text' && entry.line.ask === undefined && entry.line.share === undefined
}

/** Another session's message or the notice about it that began a turn (BTN-2216): what it says is not the user's. */
const isPeerTurn = (line: FeedLine): boolean => line.kind === 'peer' && line.midTurn !== true

/**
 * The entries that end a finished turn (BTN-1954): the agent's last text before what began the next one, and the feed's
 * last text once the session has stopped working. Each holds the message's foot — its copy button and "25 minutes ago";
 * the texts between them are the turn's way there and keep the time in the margin. `over` — the last turn has ended.
 */
export function turnEnds(entries: readonly FeedEntry[], over: boolean): Set<number> {
  const ends = new Set<number>()
  let last = -1
  entries.forEach((entry, index) => {
    if (isAgentText(entry)) last = index
    else if (entry.kind === 'line' && (isReply(entry.line) || isPeerTurn(entry.line)) && last >= 0) {
      ends.add(last)
      last = -1
    }
  })
  if (over && last >= 0) ends.add(last)
  return ends
}
