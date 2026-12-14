import { useContext, useEffect, useReducer, type ReactNode } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatClock, formatElapsed, formatLineTime } from '../format.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { Tipped } from '../ui/Tipped.js'
import { CommandStopContext, StopCommandButton } from './CommandStop.js'
import { commandTitle } from './commandStops.js'
import { turnPhase, type TurnFacts, type TurnPhase } from './turnPhase.js'

const TICK_MS = 1_000

/**
 * The window's one phase of the turn: the line tells it, and the feed leaves the stop of the command it names to the line
 * (BTN-2143). Time alone ends only a delivery, so the window ticks during one and no longer.
 */
export function useTurnPhase(facts: TurnFacts | null): TurnPhase | null {
  const [, tick] = useReducer((count: number) => count + 1, 0)
  const phase = facts === null ? null : turnPhase(facts, Date.now())
  const delivering = phase?.kind === 'delivering'
  useEffect(() => {
    if (!delivering) return
    const timer = setInterval(tick, TICK_MS)
    return () => clearInterval(timer)
  }, [delivering])
  return phase
}

/**
 * The current action and its ticking clock. During delivery the mark under the message takes their place (BTN-1362).
 * `call` — the command the line names, when it can be stopped (`turnCall`).
 */
export function TurnLine({ phase, command, call }: { phase: TurnPhase | null; command: { since: string; usual: number } | null; call: FeedLine | null }) {
  const now = useNow(TICK_MS)
  const { stopping } = useContext(CommandStopContext)
  if (phase === null || phase.kind === 'delivering') return null
  const elapsed = phase.since === null ? null : formatElapsed(now.getTime() - Date.parse(phase.since))
  const named = phase.kind === 'running' ? phase.tool : phase.kind === 'background' ? phase.command : null
  const doing = call?.tool !== undefined && stopping.has(call.tool)
    ? t.session.chat.stopping(named ?? commandTitle(call))
    : phase.kind === 'background'
      ? t.session.chat.background(phase.command)
      : phase.kind === 'thinking'
        ? t.session.chat.thinking
        : t.session.chat.running(phase.tool)
  // The running command's own clock against its usual time (BTN-1303), a fact of its own before the action.
  const usual = phase.kind === 'running' && command !== null
    ? t.session.chat.tools.runningUsual(formatClock(now.getTime() - Date.parse(command.since)), formatClock(command.usual * 1000))
    : undefined
  return <TurnRow doing={doing} elapsed={elapsed} since={phase.since} usual={usual} action={call !== null && <StopCommandButton line={call} told />} />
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
