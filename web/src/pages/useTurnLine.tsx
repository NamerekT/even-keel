/** The turn of the session under the chat's feed: its line, the commands that can be stopped and the turns' ends. */
import { useMemo } from 'react'
import { say } from '../i18n/index.js'
import type { SessionView } from '../../../src/state.js'
import type { ChatTarget, TranscriptWindowProps } from './transcriptProps.js'
import type { FeedChecks } from './checkRuns.js'
import { backgroundTitle, turnCall } from './commandStops.js'
import { CommandStopContext, useCommandStops } from './CommandStop.js'
import { NoticeFixButton } from './FixButtons.js'
import { isReply } from './sentLines.js'
import { turnDrawing } from './turnDrawings.js'
import { turnEnds } from './turnEnds.js'
import { TurnLine, turnLineShown, useTurnOver, useTurnPhase } from './TurnLine.js'
import { turnSession } from './turnPhase.js'
import { runningCommand, type UsualTimes } from './usualTimes.js'
import type { TranscriptFeed } from './useTranscriptFeed.js'
import type { FeedEntry } from './toolGroups.js'

interface Session extends Pick<TranscriptWindowProps, 'launching' | 'live' | 'foot'> {
  sessionId: string
  chat: ChatTarget | undefined
  ownSession: SessionView | undefined
  feed: TranscriptFeed
  usual: UsualTimes
  entries: FeedEntry[] | null
  feedChecks: FeedChecks
}

export function useTurnLine({ sessionId, chat, ownSession, feed: { handing, lines, turn, commands, awaitingFirstPrompt, delivered }, usual, entries, feedChecks, launching, live, foot }: Session) {
  const turning = turnSession(chat?.session, ownSession, handing.shown !== null)
  const command = runningCommand(lines, turn?.tool, usual)
  // Only a chat offers a stop: a window that reads a transcript alone changes nothing in its session.
  const stops = useCommandStops(sessionId, commands, { live: live && handing.shown === null && (chat !== undefined || foot !== undefined), turning: turning !== null })
  const stopFailure = stops.failure !== null && (
    <p role="alert" className="notice notice--error">
      {say(stops.failure)} <NoticeFixButton project={chat?.project ?? null} notice={stops.failure} />
    </p>
  )
  const waited = backgroundTitle(lines, commands)
  const firstStart = launching === true && awaitingFirstPrompt
  const phase = useTurnPhase(turning === null && !firstStart ? null : {
    working: turning?.lamp === 'working',
    starting: firstStart || turning?.starting === true,
    turn,
    lastReplyAt: lines?.findLast(isReply)?.at ?? null,
    answers: [chat?.answeredAt ?? null, delivered.findLast((each) => !each.midTurn && each.decision === undefined)?.line.at ?? null].filter((at) => at !== null),
    delivering: chat?.delivering ?? false,
    background: turning?.background == null ? null : { command: turning.background.command, since: turning.lastActivityAt },
    waits: waited === null ? null : { command: waited, since: lines?.at(-1)?.at ?? null },
    wake: turning?.wake === undefined ? null : { at: turning.wake.at, since: turning.lastActivityAt },
  })
  // A session that only waits for its background command (EKR-154) or its own alarm has ended its turn.
  const over = useTurnOver(turning === null || (turn !== null && (phase === null || phase.kind === 'background' || phase.kind === 'asleep')))
  const ends = useMemo(() => turnEnds(entries ?? [], over), [entries, over])
  const called = turnCall(lines, stops.calls, phase)
  const inTurn = called?.tool ?? null
  const placed = useMemo(() => ({ ...stops, inTurn }), [stops, inTurn])
  const turnLine = turnLineShown(phase) && (
    <CommandStopContext.Provider value={placed}>
      <TurnLine phase={phase} drawing={turnDrawing(phase, lines ?? [], feedChecks)} command={command} call={called} />
    </CommandStopContext.Provider>
  )
  return { stopFailure, turnLine, placed, ends }
}
