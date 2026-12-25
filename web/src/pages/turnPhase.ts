import type { Lamp } from '../../../src/sessions/agents.js'
import type { Turn } from '../../../src/sessions/transcript.js'

/** Longest an answer is taken to be on its way: the service's hold on a resumed session (`src/sessions/holds.ts`). */
const DELIVERY_MS = 3 * 60_000

export interface TurnFacts {
  /** The session's lamp is `working`. */
  working: boolean
  /** Its process is being brought up for the message (`SessionView.starting`, a project chat's first launch); the lamp may lag. */
  starting?: boolean
  /** The last turn of the session's transcript. */
  turn: Turn | null
  /** When the transcript's last prompt or answer was written. */
  lastReplyAt: string | null
  /** The moments the latest answers to the session are known by: sent from the chat, taken by the service. */
  answers: string[]
  /** The service is delivering an answer to the session now. */
  delivering: boolean
  /** The turn has ended and the session waits for its background command (`SessionView.background`); `since` — the turn's last line. */
  background?: { command: string | null; since: string | null } | null
  /** The same as the feed tells it, ahead of the lamp: the last command that runs in the background; `null` — none. */
  waits?: { command: string; since: string | null } | null
  /** The turn has ended and the session sleeps until its own alarm `at` (`SessionView.wake`, BTN-2462); `since` — the turn's last line. */
  wake?: { at: string; since: string | null } | null
}

/**
 * What the chat's turn line says: an answer on its way — the transcript still ends in the turn before, so the line says
 * nothing (the message's mark tells it, BTN-1362), or that the session starts, while it really does (BTN-2239); then the
 * turn: thinking or running a tool. The clock runs from the send of
 * the answer into the turn it began, so it does not jump back when the answer's prompt lands. A turn that has ended
 * while its background command runs waits for that command, not thinks (BTN-960); one that set itself an alarm sleeps
 * until it, with no clock (BTN-2462).
 *
 * The transcript is heard at once and the lamp only on the service's next pass, up to three seconds and the stop hooks
 * later, so the transcript wins: an answered turn is over whatever the lamp says, and a turn begun after the wait for a
 * command ends that wait.
 */
export type TurnPhase =
  | { kind: 'delivering'; since: string }
  | { kind: 'starting'; since: string }
  | { kind: 'background'; command: string | null; since: string | null }
  | { kind: 'asleep'; at: string; since: null }
  | { kind: 'thinking'; since: string | null }
  | { kind: 'running'; tool: string; since: string | null }

/**
 * The session whose turn the window's line tells: a task chat's, else the window's own — a project chat's, whose window
 * has no task chat (BTN-1427). None while it neither works nor starts, or a handover takes the line's place.
 */
export function turnSession<S extends { lamp: Lamp; starting?: true }>(chat: S | undefined, own: S | undefined, handing: boolean): S | null {
  const session = chat ?? own
  return session === undefined || handing || (session.lamp !== 'working' && session.starting !== true) ? null : session
}

/** A message still queued begins the next turn at once: the session is not at rest between the two. */
const isOver = (turn: Turn): boolean => (turn.ended === true || turn.answered === true) && (turn.queued ?? []).length === 0

export function turnPhase(facts: TurnFacts, now: number): TurnPhase | null {
  if (!facts.working && facts.starting !== true) return null
  const moments = facts.answers.map((at) => Date.parse(at)).filter((at) => Number.isFinite(at))
  const latest = moments.length === 0 ? null : Math.max(...moments)
  // The chat's send and the service's take of one answer are a moment apart: the clock runs from the first.
  const answer = latest === null ? null : Math.min(...moments.filter((at) => at >= latest - DELIVERY_MS))
  const turnAt = facts.turn === null || facts.turn.startedAt === '' ? null : Date.parse(facts.turn.startedAt)
  if (answer !== null && latest !== null) {
    const landed =
      !facts.delivering &&
      ((turnAt !== null && turnAt >= answer) || (facts.lastReplyAt !== null && Date.parse(facts.lastReplyAt) >= answer) || now - latest > DELIVERY_MS)
    if (!landed) return { kind: facts.starting === true ? 'starting' : 'delivering', since: new Date(answer).toISOString() }
  }
  if (!facts.working) return null
  // A turn begun after the wait's last line ends the wait, though the lamp has not told it yet.
  const rests = (since: string | null) => turnAt === null || since === null || turnAt <= Date.parse(since)
  if (facts.background != null && rests(facts.background.since)) return { kind: 'background', ...facts.background }
  if (facts.wake != null && rests(facts.wake.since)) return { kind: 'asleep', at: facts.wake.at, since: null }
  if (facts.turn === null) return null
  if (isOver(facts.turn)) return facts.waits == null ? null : { kind: 'background', ...facts.waits }
  // The answer landed in an earlier turn: this one was begun by a background command's end.
  const replyAt = facts.lastReplyAt === null ? null : Date.parse(facts.lastReplyAt)
  const later = answer !== null && turnAt !== null && replyAt !== null && replyAt >= answer && turnAt > replyAt
  const since = turnAt === null ? null : answer !== null && !later && turnAt <= answer + DELIVERY_MS ? new Date(answer).toISOString() : facts.turn.startedAt
  return facts.turn.tool === null ? { kind: 'thinking', since } : { kind: 'running', tool: facts.turn.tool, since }
}
