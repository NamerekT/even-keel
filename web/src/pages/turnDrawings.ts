import { useEffect, useRef, useState } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import type { FeedChecks } from './checkRuns.js'
import { toolKind, type ToolKind } from './toolGroups.js'
import type { TurnPhase } from './turnPhase.js'

/** The small drawings of the chat's turn line, one a kind of action (BTN-2373). */
export type Drawing = 'rings' | 'scan' | 'lines' | 'tiles' | 'grid' | 'wave'

const OF_TOOL: Record<ToolKind, Drawing> = { read: 'lines', edit: 'lines', search: 'scan', run: 'tiles', page: 'tiles', other: 'tiles' }

/** A drawing stands at least this long: most reads and searches are over within a fraction of a second. */
const HOLD_MS = 1000
/** A little over `--motion-appear`, the fade of the one that leaves. */
const LEAVE_MS = 250

/** The drawing of what the session does. A test run is told by the checks the service read in the feed's commands. */
export function turnDrawing(phase: Exclude<TurnPhase, { kind: 'delivering' }>, lines: readonly FeedLine[], checks: FeedChecks): Drawing {
  if (phase.kind === 'thinking') return 'rings'
  if (phase.kind !== 'running') return 'wave'
  const drawing = OF_TOOL[toolKind(phase.tool.split(' ', 1)[0])]
  const command = drawing === 'tiles' ? lines.findLast((line) => line.kind === 'tool' && line.text === phase.tool)?.detail : undefined
  const kinds = command === undefined ? undefined : checks[command]?.kinds
  return kinds?.some((kind) => kind === 'test' || kind === 'e2e') === true ? 'grid' : drawing
}

/** The drawing in sight and the one that fades out under it: `wanted` comes once the last has stood its time. */
export function useHeldDrawing(wanted: Drawing): { shown: Drawing; leaving: Drawing | null } {
  const [held, setHeld] = useState<{ shown: Drawing; leaving: Drawing | null }>({ shown: wanted, leaving: null })
  const since = useRef(Date.now())
  useEffect(() => {
    if (wanted === held.shown) return
    const timer = setTimeout(() => {
      since.current = Date.now()
      setHeld({ shown: wanted, leaving: held.shown })
    }, Math.max(0, since.current + HOLD_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [wanted, held.shown])
  useEffect(() => {
    if (held.leaving === null) return
    const timer = setTimeout(() => setHeld((now) => ({ ...now, leaving: null })), LEAVE_MS)
    return () => clearTimeout(timer)
  }, [held.leaving])
  return held
}
