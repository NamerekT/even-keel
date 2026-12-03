import { isReply } from './sentLines.js'
import type { FeedEntry } from './toolGroups.js'

/** A text the agent wrote to the user: not a question's card and not the files it sent. */
export function isAgentText(entry: FeedEntry): boolean {
  return entry.kind === 'line' && entry.line.kind === 'text' && entry.line.ask === undefined && entry.line.share === undefined
}

/**
 * The entries that end a finished turn (BTN-1954): the agent's last text before the user's next message, and the feed's
 * last text once the session has stopped working. Each holds the message's foot — its copy button and "25 minutes ago";
 * the texts between them are the turn's way there and keep the time in the margin. `turning` is the session whose turn
 * the window tells (`turnSession`); one that only waits for its background command has ended its turn (EKR-154).
 */
export function turnEnds(entries: readonly FeedEntry[], turning: { background?: unknown } | null): Set<number> {
  const working = turning !== null && turning.background == null
  const ends = new Set<number>()
  let last = -1
  entries.forEach((entry, index) => {
    if (isAgentText(entry)) last = index
    else if (entry.kind === 'line' && isReply(entry.line) && last >= 0) {
      ends.add(last)
      last = -1
    }
  })
  if (!working && last >= 0) ends.add(last)
  return ends
}
