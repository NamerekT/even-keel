/**
 * The reading of the chat window's transcript and what keeps the feed in place under it: a change of session, the poll,
 * the following of the end, the part above. The order of the effects matters: do not move them past each other.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { noticeOf } from '../../../src/notice/notice.js'
import type { SessionMail } from '../../../src/sessions/mail.js'
import type { FeedLine } from '../../../src/sessions/transcript.js'
import { later } from '../live/background.js'
import type { LiveActions } from '../live/actions.js'
import type { SessionView } from '../../../src/state.js'
import { COPY_POLL_MS, COPY_WAIT_MS, followCopy, keyOf, sourceAfter, sourceOf } from './copiedFeed.js'
import { watchFeed, type useFeedPin } from './feedPin.js'
import { withEdits } from './lateEdits.js'
import { withPeers } from './latePeers.js'
import { observeMessages } from './sentLines.js'
import { keepCommands } from './commandStops.js'
import { NO_PAST } from './useOlderFeed.js'
import type { TranscriptFeed } from './useTranscriptFeed.js'
import { withEnded } from './checkRuns.js'
import { withTook } from './usualTimes.js'

const POLL_MS = 5_000

interface Reading {
  feed: TranscriptFeed
  sessionId: string
  live: boolean
  /** The session the chat shows, for a resume's copy. */
  session: SessionView | null
  oneTalk: boolean | undefined
  mail: SessionMail | undefined
  /** The list of the feed is mounted. */
  listed: boolean
  list: RefObject<HTMLDivElement | null>
  pin: ReturnType<typeof useFeedPin>
  transcript: LiveActions['transcript']
  onTranscript: LiveActions['onTranscript']
  /** Closes the picture on view: another talk has none of it. */
  closeViewer: () => void
}

export function useTranscriptRead({ feed, sessionId, live, session, oneTalk, mail, listed, list, pin: { pin, follow, refill, hush }, transcript, onTranscript, closeViewer }: Reading) {
  const { recordedNow, copying, older, past, filled, setFilled, lines, sent, setSent, setLines, setSource, setReadFor, setTurn, setCommands, setWorkdir, setMissing, setError } = feed
  const shownSession = useRef(sessionId)
  /** How many lines of the session's transcript are read. */
  const count = useRef(0)
  const [attempt, setAttempt] = useState(0)
  /** The last read failed: the next one catches up on what the broken link missed, no news to glide in. */
  const down = useRef(false)

  // A handoff keeps the window open and swaps only its feed for the new session's. A project chat's first session keeps
  // the message that started it on view until its transcript has it. A resume's copy is the same talk: the feed, the sent
  // lines and the reader's place stay, and its transcript goes on from them (EKR-238).
  useLayoutEffect(() => {
    const before = shownSession.current
    const changedSession = before !== '' && before !== sessionId
    const copyOf = session?.copyOf
    const sameTalk = changedSession && (oneTalk === true || copyOf === before)
    shownSession.current = sessionId
    copying.current = sameTalk || copyOf !== undefined ? { until: Date.now() + COPY_WAIT_MS } : null
    count.current = 0
    setReadFor(null)
    setTurn(null)
    setCommands(undefined)
    setMissing(false)
    if (sameTalk) {
      setLines((now) => now ?? undefined)
      return
    }
    refill()
    older.reset()
    setFilled(false)
    setLines(undefined)
    setSource((now) => (now.session === sessionId ? now : sourceOf(sessionId)))
    if (changedSession) {
      setSent(observeMessages([], mail?.mail ?? [], []))
      closeViewer()
    }
  }, [sessionId])

  // Retry closes a read still waiting, such as the poll's: one more of the same would only queue behind it.
  const retry = () => {
    setError(null)
    setAttempt(attempt + 1)
  }

  // Delivering an answer stops the session for a while: the lines read so far stay, reading goes on from them.
  // A live transcript is read when the service says its file changed; the poll only covers a missed word.
  useEffect(() => {
    if (sessionId === '') {
      setLines([])
      return
    }
    let alive = true
    const reader = new AbortController()
    let cancel = () => {}
    let reading = false
    let again = false
    const waitsForCopy = () => copying.current !== null && Date.now() < copying.current.until
    const read = async () => {
      if (reading) {
        again = true
        return
      }
      reading = true
      cancel()
      const from = count.current
      try {
        // The first read asks for the chat from its last compaction on; a copy's is followed by the whole one.
        const found = await transcript(sessionId, from, reader.signal, from === 0 && copying.current === null ? { tail: true } : undefined)
        if (!alive) return
        if (down.current) hush()
        down.current = false
        setError(null)
        setTurn(found?.turn ?? null)
        setCommands((now) => keepCommands(now, found?.commands))
        if (found?.workdir !== undefined) setWorkdir(found.workdir)
        const waits = waitsForCopy()
        const held = copying.current === null ? [] : (recordedNow.current ?? [])
        if (found === null) {
          if (from === 0 && !waits) {
            if (held.length === 0) setLines(null)
            else setMissing(true)
          }
        } else if (copying.current !== null) {
          const next = followCopy(held, found.lines, !waits)
          if (next !== null) {
            copying.current = null
            count.current = found.lines.length
            // The part above stays loadable only while the copy counts the lines as the feed it follows did.
            const at = older.pastNow.current.from
            if (at > 0 && (next === found.lines || found.lines[at] === undefined || keyOf(found.lines[at]) !== keyOf(held[0]!))) older.open(NO_PAST)
            setLines(next)
            setMissing(false)
            setSource((now) => (now.session === sessionId ? now : sourceAfter(now, sessionId, next === found.lines ? [] : held)))
            // The queue of the stopped session is gone with it; what the copy still holds queued is taken below.
            setSent((now) => now.filter((each) => typeof each.id === 'number' || each.queueKey === undefined || each.mailId !== undefined))
          }
        } else if (from === 0 || found.lines.length > 0 || found.took !== undefined || found.ended !== undefined) {
          const late = (held: FeedLine[]) => withEdits(withPeers(withEnded(withTook(held, found.took), found.ended), found.peers), found.edits)
          count.current = (from === 0 ? (found.from ?? 0) : from) + found.lines.length
          if (from === 0) older.open({ from: found.from ?? 0, older: found.older ?? [] })
          else {
            const { pastNow } = older
            const kept = late(pastNow.current.older)
            if (kept !== pastNow.current.older) older.setPast({ from: pastNow.current.from, older: kept })
          }
          setLines((current) => (from === 0 || current == null ? found.lines : [...late(current), ...found.lines]))
        }
        const queued = found?.turn?.queued
        if (queued?.length) setSent(now => observeMessages(now, [], queued))
        if (!waits || copying.current === null) setReadFor(sessionId)
      } catch (reason) {
        if (!alive) return
        down.current = true
        setError(noticeOf(reason))
      }
      reading = false
      if (!alive) return
      if (again) {
        again = false
        void read()
      } else if (waitsForCopy()) cancel = later(() => void read(), COPY_POLL_MS)
      else if (live) cancel = later(() => void read(), POLL_MS)
    }
    const off = live ? onTranscript(sessionId, () => void read()) : undefined
    void read()
    return () => {
      alive = false
      reader.abort()
      cancel()
      off?.()
    }
  }, [sessionId, live, attempt])

  useLayoutEffect(follow, [lines, sent, listed])

  // After `follow`: the part above is read while too little of the feed stands above the view, and the feed is shown
  // once it fills the window, or cannot.
  useLayoutEffect(() => {
    if (!listed) return
    older.fill()
    const element = list.current
    if (!filled && element !== null && (past.from === 0 || older.error !== null || element.scrollHeight > element.clientHeight)) setFilled(true)
  }, [lines, past, listed, older.error])

  // The feed also changes size without new lines — a message joins the mail list, the composer grows, images and late layout
  // stretch the content after the first scroll: keep a pinned feed at its end.
  useEffect(() => {
    const element = list.current
    // A taller view or a fold closed may leave too little above it.
    const resized = () => {
      pin()
      older.fill()
    }
    return element === null ? undefined : watchFeed(element, resized)
  }, [listed, past.from > 0])

  return { retry }
}
