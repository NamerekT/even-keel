/** What the chat window draws of its feed: the entries, the questions in it and where the session stopped on a limit. */
import { useMemo } from 'react'
import type { Ask } from '../../../src/sessions/ask.js'
import type { WindowTask } from './transcriptProps.js'
import { answeredAsks } from './composerHold.js'
import { limitStops, withLimitStops } from './limitStops.js'
import { feedEntries } from './toolGroups.js'
import { isAgentText } from './turnEnds.js'
import type { TranscriptFeed } from './useTranscriptFeed.js'

export function useFeedEntries({ all, delivered, loaded, lines, past, older }: TranscriptFeed, sessionId: string, task: WindowTask | undefined) {
  // A reply sent from here counts after the transcript took over too: a late view of the session never brings its question back.
  const answered = useMemo(() => answeredAsks([...(all ?? []), ...delivered.map((each) => each.line)]), [all, delivered])
  const asks = useMemo(() => new Map<string, Ask>((all ?? []).flatMap((line) => (line.ask === undefined ? [] : [[line.ask.id, line.ask]]))), [all])
  const found = limitStops(task?.runs, sessionId, task?.hold ?? null)
  const limited = found.some((stop) => stop.wait !== null)
  const marksOfLimit = useMemo(() => found, [JSON.stringify(found)])
  // What is drawn: from the first loaded line on.
  const onPage = useMemo(() => (all === null || past.from === 0 || loaded?.[0] === undefined ? all : all.slice(Math.max(0, all.indexOf(loaded[0])))), [all])
  const recordedEntries = useMemo(
    () => (onPage == null ? null : feedEntries(onPage.filter((line) => line.ask === undefined || !answered.has(line.ask.id)))),
    [onPage, answered],
  )
  const entries = useMemo(() => {
    if (recordedEntries === null) return null
    // A stop before the loaded part comes with its segment.
    const since = past.from === 0 ? '' : (loaded?.[0]?.at ?? '')
    return withLimitStops(recordedEntries, since === '' ? marksOfLimit : marksOfLimit.filter((stop) => stop.at >= since))
  }, [recordedEntries, marksOfLimit])
  const anchor = loaded?.[older.openedAt - past.from]
  const prepended = useMemo(() => Math.max(0, entries?.findIndex((entry) => entry.kind === 'line' && entry.line === anchor) ?? 0), [entries, anchor])
  const lastText = useMemo(
    () => entries?.findLastIndex(isAgentText) ?? -1,
    [entries],
  )
  const said = useMemo(() => (lines === undefined ? undefined : (entries?.slice(prepended).filter(isAgentText).length ?? 0)), [lines, entries, prepended])
  return { answered, asks, limited, onPage, entries, prepended, lastText, said }
}
