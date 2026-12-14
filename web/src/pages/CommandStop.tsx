import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { FeedLine, RunningCommand } from '../../../src/sessions/feed.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { later } from '../live/background.js'
import { useLive } from '../live/context.js'
import { StopIcon } from '../ui/icons.js'
import { commandTitle, stillStopping, stoppableCalls, type StoppableCalls } from './commandStops.js'
import './commandStop.css'

/** A stopped command's end reaches the transcript within a few seconds; a button that still says "Stopping…" by then can be pressed again. */
const SETTLE_MS = 30_000

interface CommandStops {
  calls: StoppableCalls
  stopping: ReadonlySet<string>
  stop: (line: FeedLine) => void
}

const NONE: CommandStops = { calls: new Map(), stopping: new Set(), stop: () => {} }

/** The commands of the feed the user can stop now (BTN-2129); a feed without a chat offers none. */
export const CommandStopContext = createContext<CommandStops>(NONE)

export function useStoppable(tool: string | undefined): RunningCommand | undefined {
  const { calls } = useContext(CommandStopContext)
  return tool === undefined ? undefined : calls.get(tool)
}

/**
 * The stops of one session's commands: a press is sent at once, and its button says "Stopping…" until the command has
 * left the running ones. `failure` is why the last one was not stopped.
 */
export function useCommandStops(sessionId: string, commands: RunningCommand[] | undefined, session: { live: boolean; turning: boolean }): CommandStops & { failure: Notice | null } {
  const actions = useLive()
  const command = useRef(actions.command)
  command.current = actions.command
  const [stopping, setStopping] = useState<ReadonlySet<string>>(NONE.stopping)
  const [failure, setFailure] = useState<Notice | null>(null)
  // An answer that comes after the window went over to another session is not that session's.
  const shown = useRef(sessionId)
  shown.current = sessionId
  useEffect(() => {
    setStopping(NONE.stopping)
    setFailure(null)
  }, [sessionId])
  useEffect(() => setStopping((now) => stillStopping(now, commands)), [commands])

  const release = useCallback((tool: string) => setStopping((now) => (now.has(tool) ? new Set([...now].filter((each) => each !== tool)) : now)), [])
  const stop = useCallback((line: FeedLine) => {
    const { tool } = line
    if (tool === undefined) return
    setFailure(null)
    setStopping((now) => new Set([...now, tool]))
    command.current('session/command/stop', { sessionId, tool, title: commandTitle(line) }).then(
      () => void later(() => release(tool), SETTLE_MS),
      (reason: unknown) => {
        if (shown.current !== sessionId) return
        release(tool)
        setFailure(noticeOf(reason))
      },
    )
  }, [sessionId, release])
  const calls = useMemo(() => stoppableCalls(commands, { live: session.live, turning: session.turning }), [commands, session.live, session.turning])
  return useMemo(() => ({ calls, stopping, stop, failure }), [calls, stopping, stop, failure])
}

/** "Stop the command" at a running command: in its call's row and in the turn line. */
export function StopCommandButton({ line }: { line: FeedLine }) {
  const { stopping, stop } = useContext(CommandStopContext)
  const busy = line.tool !== undefined && stopping.has(line.tool)
  const label = busy ? t.session.chat.tools.stopping : t.session.chat.tools.stop
  return (
    <button type="button" className="button button--small command-stop" aria-label={label} aria-disabled={busy || undefined} onClick={() => !busy && stop(line)}>
      <StopIcon />
      <span className="command-stop__label">{label}</span>
    </button>
  )
}
