/**
 * What the chat window holds of its session's feed: the lines read of the transcript, the ones sent from here that it
 * does not have yet, and the chat they make together. `useTranscriptRead` reads into it, `useSending` adds to it.
 */
import { useLayoutEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { Notice } from '../../../src/notice/notice.js'
import type { RunningCommand } from '../../../src/sessions/feed.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import type { FeedLine, Turn } from '../../../src/sessions/transcript.js'
import type { LiveActions } from '../live/actions.js'
import type { ChatHandover } from '../sessionStart.js'
import { sourceOf } from './copiedFeed.js'
import { useFeedNews } from './FeedEnd.js'
import { useLocalPictures } from './localPictures.js'
import { observeMessages, sentFeed, shownLines, type FeedMark, type SentLine } from './sentLines.js'
import { useHandover } from './useHandover.js'
import { useOlderFeed } from './useOlderFeed.js'
import { useUsualTimes } from './usualTimes.js'

interface Window {
  /** `null` — a project chat before its first message. */
  session: string | null
  sessionId: string
  initialPrompt: FeedLine | undefined
  mail: SessionMail | undefined
  handover: ChatHandover | null
  project: string | undefined
  transcript: LiveActions['transcript']
  list: RefObject<HTMLDivElement | null>
  /** The reader is away from the feed's end. */
  away: boolean
  keepPlace: Parameters<typeof useOlderFeed>[0]['keepPlace']
}

export function useTranscriptFeed({ session, sessionId, initialPrompt, mail, handover, project, transcript, list, away, keepPlace }: Window) {
  const [recorded, setLines] = useState<FeedLine[] | null | undefined>(undefined)
  const recordedNow = useRef(recorded)
  recordedNow.current = recorded
  // While the session is a resume's copy whose transcript is not read yet: the feed of the one it copied stays (EKR-238).
  const copying = useRef<{ until: number } | null>(null)
  // A long chat opens at its last compaction; `recorded` is what is loaded of it (BTN-1920).
  const older = useOlderFeed({
    list,
    off: () => copying.current !== null,
    read: (cut, signal) => transcript(sessionId, 0, signal, cut),
    setLines,
    keepPlace,
  })
  const { past } = older
  /** The window shows a feed that opens filled: a short part waits for the one above it. */
  const [filled, setFilled] = useState(false)
  const [missing, setMissing] = useState(false)
  const [source, setSource] = useState(() => sourceOf(sessionId))
  // The session `lines` were read of: right after a handoff they are still the old session's for a render.
  const [readFor, setReadFor] = useState<string | null>(null)
  const [turn, setTurn] = useState<Turn | null>(null)
  const [commands, setCommands] = useState<RunningCommand[] | undefined>(undefined)
  const [workdir, setWorkdir] = useState<string | null>(null)
  const [error, setError] = useState<Notice | null>(null)
  const [sent, setSent] = useState<SentLine[]>(() => initialPrompt === undefined ? [] : [{ id: 0, line: initialPrompt, after: 0, midTurn: false, first: true }])
  const sentCount = useRef(sent.length)
  const localPictures = useLocalPictures(source.talk)
  const { lines: loaded, awaitingFirstPrompt, starting } = useMemo(() => shownLines(session, recorded, sent, past.from > 0), [session, recorded, sent, past.from > 0])
  // The chat as it is read from: what is kept of the part not loaded, then the loaded lines.
  const lines = useMemo(() => (loaded == null || past.older.length === 0 ? loaded : [...past.older, ...loaded]), [loaded, past.older])
  const opened = useMemo(() => loaded?.slice(Math.max(0, older.openedAt - past.from)), [loaded, older.openedAt, past.from])
  const news = useFeedNews(opened, away)
  const handing = useHandover(handover, sessionId, readFor === sessionId ? lines : undefined)
  // Everything the feed is built of is kept between renders: a live state event that leaves the feed alone must not
  // rebuild it, its cost grows with the chat (BTN-1919).
  const feed = useMemo(() => (lines == null ? null : sentFeed(lines, sent, past.older.length - past.from)), [lines, sent])
  const usual = useUsualTimes(project, sessionId, lines)
  const all = feed?.all ?? null
  const marks = useMemo(() => feed?.marks ?? new Map<FeedLine, FeedMark>(), [feed])
  const delivered = useMemo(() => sent.filter((each) => each.failed !== true), [sent])
  useLayoutEffect(() => {
    setSent(now => observeMessages(now, mail?.mail ?? [], []))
  }, [mail?.mail, sessionId])

  return {
    recorded, recordedNow, setLines, copying, older, past, filled, setFilled, missing, setMissing, source, setSource, setReadFor,
    turn, setTurn, commands, setCommands, workdir, setWorkdir, error, setError, sent, setSent, sentCount, localPictures,
    loaded, awaitingFirstPrompt, starting, lines, news, handing, feed, usual, all, marks, delivered,
  }
}

export type TranscriptFeed = ReturnType<typeof useTranscriptFeed>

export type SetSent = Dispatch<SetStateAction<SentLine[]>>
