import type { ReactNode } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatClock, formatElapsed, formatLineTime } from '../format.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { Tipped } from '../ui/Tipped.js'
import { StopCommandButton } from './CommandStop.js'
import { turnCall, type StoppableCalls } from './commandStops.js'
import { turnPhase, type TurnFacts } from './turnPhase.js'

const TICK_MS = 1_000

/**
 * The current action and its ticking clock. During delivery the mark under the message takes their place (BTN-1362).
 */
export function TurnLine({ facts, command, lines, stoppable }: { facts: TurnFacts; command: { since: string; usual: number } | null; lines: FeedLine[] | null | undefined; stoppable: StoppableCalls }) {
  const now = useNow(TICK_MS)
  const phase = turnPhase(facts, now.getTime())
  if (phase === null || phase.kind === 'delivering') return null
  const call = turnCall(lines, stoppable, phase)
  const elapsed = phase.since === null ? null : formatElapsed(now.getTime() - Date.parse(phase.since))
  const doing =
    phase.kind === 'background'
      ? t.session.chat.background(phase.command)
      : phase.kind === 'thinking'
        ? t.session.chat.thinking
        : t.session.chat.running(phase.tool)
  // The running command's own clock against its usual time (BTN-1303), a fact of its own before the action.
  const usual = phase.kind === 'running' && command !== null
    ? t.session.chat.tools.runningUsual(formatClock(now.getTime() - Date.parse(command.since)), formatClock(command.usual * 1000))
    : undefined
  return <TurnRow doing={doing} elapsed={elapsed} since={phase.since} usual={usual} action={call !== null && <StopCommandButton line={call} />} />
}

/**
 * The lamp, the turn's clock as a grey pill of a fixed width, then what the session does: the action's text always starts
 * at one place, and a long one is cut, never the pill (BTN-1427). The pill's tip tells when the turn began. `action` —
 * the button at the right end, the stop of the running command (BTN-2129).
 */
export function TurnRow({ doing, elapsed, since, usual, action }: { doing: string; elapsed: string | null; since: string | null; usual?: string; action?: ReactNode }) {
  const pill = elapsed === null ? null : <span className="count-badge transcript__turn-time">{elapsed}</span>
  return (
    <span className="transcript__turn">
      <span className="lamp lamp--working" aria-hidden="true" />
      {pill !== null && since !== null ? (
        <Tipped inline focusable align="start" className="transcript__turn-tip" tip={t.session.chat.turnSince(formatLineTime(since))}>
          {pill}
        </Tipped>
      ) : (
        pill
      )}
      {usual !== undefined && <span className="transcript__turn-usual">{usual}</span>}
      <span className="transcript__turn-text">{doing}</span>
      {action}
    </span>
  )
}
