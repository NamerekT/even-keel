import { useContext, useEffect, useReducer, useRef, useState, type ReactNode } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatClock, formatElapsed, formatLineTime, formatMoment } from '../format.js'
import { t } from '../i18n/index.js'
import { useNow } from '../layout/useNow.js'
import { Tipped } from '../ui/Tipped.js'
import { CommandStopContext, StopCommandButton } from './CommandStop.js'
import { commandTitle } from './commandStops.js'
import { TurnDrawing } from './TurnDrawing.js'
import type { Drawing } from './turnDrawings.js'
import { turnPhase, type TurnFacts, type TurnPhase } from './turnPhase.js'
import './turnGlint.css'

const TICK_MS = 1_000
const TURN_OVER_MS = 500

/**
 * The window's one phase of the turn: the line tells it, and the feed leaves the stop of the command it names to the line
 * (BTN-2143). Time alone ends only a delivery, so the window ticks during one and no longer. A start once seen is told
 * until its message lands: the service sees the new process a moment before the transcript has the prompt (BTN-2239).
 */
export function useTurnPhase(facts: TurnFacts | null): TurnPhase | null {
  const [, tick] = useReducer((count: number) => count + 1, 0)
  const started = useRef(false)
  const now = facts === null ? null : turnPhase(facts, Date.now())
  const phase: TurnPhase | null = now?.kind === 'delivering' && started.current ? { ...now, kind: 'starting' } : now
  started.current = phase?.kind === 'starting'
  const delivering = phase?.kind === 'delivering' || phase?.kind === 'starting'
  useEffect(() => {
    if (!delivering) return
    const timer = setInterval(tick, TICK_MS)
    return () => clearInterval(timer)
  }, [delivering])
  return phase
}

/**
 * Whether the turn is over for good: a moment after the session stops working, at once when the window opens on one at
 * rest. The last lines of a turn land about when its lamp goes out, and without the pause the message's foot showed under
 * the text before the last and moved to the last one.
 */
export function useTurnOver(resting: boolean): boolean {
  const [over, setOver] = useState(resting)
  if (!resting && over) setOver(false)
  useEffect(() => {
    if (!resting) return
    const timer = setTimeout(() => setOver(true), TURN_OVER_MS)
    return () => clearTimeout(timer)
  }, [resting])
  return resting && over
}

type ShownPhase = Exclude<TurnPhase, { kind: 'delivering' }>

/** A delivery with no start of the session is told by the mark under the message alone (BTN-1362). */
export const turnLineShown = (phase: TurnPhase | null): phase is ShownPhase => phase !== null && phase.kind !== 'delivering'

/** The current action, its drawing (`turnDrawing`) and its ticking clock. `call` — the command the line names, when it can be stopped (`turnCall`). */
export function TurnLine({ phase, drawing, command, call }: { phase: ShownPhase; drawing: Drawing; command: { since: string; usual: number } | null; call: FeedLine | null }) {
  const now = useNow(TICK_MS)
  const { stopping } = useContext(CommandStopContext)
  const elapsed = phase.since === null ? null : formatElapsed(now.getTime() - Date.parse(phase.since))
  const named = phase.kind === 'running' ? phase.tool : phase.kind === 'background' ? phase.command : null
  const doing = call?.tool !== undefined && stopping.has(call.tool)
    ? t.session.chat.stopping(named ?? commandTitle(call))
    : phase.kind === 'background'
      ? t.session.chat.background(phase.command)
      : phase.kind === 'asleep'
        ? t.session.chat.asleep(formatMoment(phase.at, now))
        : phase.kind === 'starting'
          ? t.session.chat.starting
          : phase.kind === 'thinking'
            ? t.session.chat.thinking
            : t.session.chat.running(phase.tool)
  // The running command's own clock against its usual time (BTN-1303), a fact of its own before the action.
  const usual = phase.kind === 'running' && command !== null
    ? t.session.chat.tools.runningUsual(formatClock(now.getTime() - Date.parse(command.since)), formatClock(command.usual * 1000))
    : undefined
  // No turn goes yet while the session starts: the pill has no tip that tells when it began.
  return <TurnRow drawing={drawing} doing={doing} elapsed={elapsed} since={phase.kind === 'starting' ? null : phase.since} usual={usual} action={call !== null && <StopCommandButton line={call} told />} />
}

/**
 * The action's drawing, the turn's clock as a grey pill of a fixed width, then what the session does: the action's text always starts
 * at one place, and a long one is cut, never the pill (BTN-1427). The pill's tip tells when the turn began. `action` —
 * the button at the right end, the stop of the running command (BTN-2129).
 */
export function TurnRow({ drawing, doing, elapsed, since, usual, action }: { drawing: Drawing; doing: string; elapsed: string | null; since: string | null; usual?: string; action?: ReactNode }) {
  const pill = elapsed === null ? null : <span className="count-badge transcript__turn-time">{elapsed}</span>
  return (
    <span className="transcript__turn">
      <TurnDrawing drawing={drawing} />
      {pill !== null && since !== null ? (
        <Tipped inline focusable align="start" className="transcript__turn-tip" tip={t.session.chat.turnSince(formatLineTime(since))}>
          {pill}
        </Tipped>
      ) : (
        pill
      )}
      {usual !== undefined && <span className="transcript__turn-usual cap-text">{usual}</span>}
      <span key={doing} className="transcript__turn-text cap-text" data-text={doing}>{doing}</span>
      {action}
    </span>
  )
}
