import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { formatClock, formatTook } from '../format.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'

/** The usual seconds of the feed's commands, by command (BTN-1303): what the session's chat shows them against. */
export type UsualTimes = Readonly<Record<string, number>>

const NONE: UsualTimes = {}

export const UsualContext = createContext<UsualTimes>(NONE)

export function useUsual(): UsualTimes {
  return useContext(UsualContext)
}

/** A call slower than its usual by this much shows its time in yellow. */
const SLOW = 2

/** The usual seconds of a call's command; `undefined` — not a command or none known. */
export function usualOf(usual: UsualTimes, line: FeedLine): number | undefined {
  return line.detail === undefined ? undefined : usual[line.detail]
}

/** A call ran over twice its usual time. */
export function isSlow(took: number, usual: number | undefined): boolean {
  return usual !== undefined && took > SLOW * usual * 1000
}

/** The usual time written as the time beside it: seconds beside seconds, a clock beside a clock. */
export function usualText(usual: number, beside: number): string {
  return beside >= 60_000 ? formatClock(usual * 1000) : (formatTook(usual * 1000) ?? `0 ${t.units.second}`)
}

/** `lines` with the times a later read gave for calls they hold (`Feed.took`, by call id); the same array when none is new. */
export function withTook(lines: FeedLine[], took: Readonly<Record<string, number>> | undefined): FeedLine[] {
  if (took === undefined) return lines
  let changed = false
  const next = lines.map((line) => {
    const ms = line.kind === 'tool' && line.tool !== undefined ? took[line.tool] : undefined
    if (ms === undefined || line.took === ms) return line
    changed = true
    return { ...line, took: ms }
  })
  return changed ? next : lines
}

/** The command the turn runs, when its usual time is known: when its call began and that time. */
export function runningCommand(lines: FeedLine[] | null | undefined, tool: string | null | undefined, usual: UsualTimes): { since: string; usual: number } | null {
  if (lines == null || tool == null) return null
  const call = lines.findLast((line) => line.kind === 'tool')
  if (call === undefined || call.took !== undefined || call.text !== tool || call.at === '') return null
  const seconds = usualOf(usual, call)
  return seconds === undefined ? null : { since: call.at, usual: seconds }
}

/**
 * The usual times of the shell commands of `lines`, asked of the service as the set of commands grows; the feed of a
 * session outside a project asks nothing.
 */
export function useUsualTimes(project: string | undefined, session: string, lines: FeedLine[] | null | undefined): UsualTimes {
  const { read } = useLive()
  const [usual, setUsual] = useState<UsualTimes>(NONE)
  const commands = useMemo(() => [...new Set((lines ?? []).flatMap((line) => (line.kind === 'tool' && line.detail !== undefined ? [line.detail] : [])))], [lines])
  const key = commands.join('\n')
  useEffect(() => setUsual(NONE), [project, session])
  useEffect(() => {
    if (project === undefined || session === '' || commands.length === 0) return
    let alive = true
    read<UsualTimes>('project/usual', { project, session, commands }).then((found) => alive && setUsual(found), () => {})
    return () => {
      alive = false
    }
  }, [project, session, key])
  return usual
}
