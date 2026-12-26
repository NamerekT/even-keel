import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { flushSync } from 'react-dom'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import type { FeedCut } from '../../../src/sessions/feed-cut.js'
import type { Feed, FeedLine } from '../../../src/sessions/transcript.js'

/** What of a chat's transcript is above the lines on the page (`cutFeed`, BTN-1920). */
export interface Past {
  /** The index of the first loaded line in the whole transcript; 0 — the whole chat is loaded. */
  from: number
  older: FeedLine[]
}

export const NO_PAST: Past = { from: 0, older: [] }

/** A segment is read while less than this many of the view's heights of loaded feed stand above the view. */
const RESERVE = 2

interface Options {
  list: RefObject<HTMLElement | null>
  /** The feed is not the session's to read yet: a copy's transcript is awaited. */
  off: () => boolean
  read: (cut: FeedCut, signal: AbortSignal) => Promise<Feed | null>
  setLines: Dispatch<SetStateAction<FeedLine[] | null | undefined>>
  /** Puts lines above the view without moving what is on it (`useFeedPin`). */
  keepPlace: (change: () => void) => void
}

/**
 * The segments above a chat that opened at its last compaction: read one at a time as the reader nears the top, or down
 * to the place a jump asks for. A read that failed waits for `retry`.
 */
export function useOlderFeed(options: Options) {
  const [past, setState] = useState<Past>(NO_PAST)
  /** The line the chat opened at: what comes before it is no news. */
  const [openedAt, setOpenedAt] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Notice | null>(null)
  const now = useRef(past)
  const failed = useRef(false)
  const running = useRef<Promise<void> | null>(null)
  const reader = useRef(new AbortController())
  const latest = useRef(options)
  latest.current = options

  const setPast = (next: Past) => {
    now.current = next
    setState(next)
  }
  /** The first read of a session: where it opened. */
  const open = (next: Past) => {
    setPast(next)
    setOpenedAt(next.from)
  }
  const reset = () => {
    reader.current.abort()
    reader.current = new AbortController()
    running.current = null
    failed.current = false
    setLoading(false)
    setError(null)
    open(NO_PAST)
  }

  const read = async (cut: FeedCut, signal: AbortSignal) => {
    const { read, setLines, keepPlace } = latest.current
    const before = now.current.from
    setLoading(true)
    try {
      const found = await read(cut, signal)
      if (signal.aborted) return
      // A machine gone back to an older build answers the whole feed.
      const lines = found === null ? [] : found.from === undefined ? found.lines.slice(0, before) : found.lines
      const next = { from: found?.from ?? 0, older: found?.older ?? [] }
      keepPlace(() =>
        flushSync(() => {
          setLines((current) => (current == null ? current : [...lines, ...current]))
          setPast(next)
          setLoading(false)
        }),
      )
    } catch (reason) {
      if (signal.aborted) return
      failed.current = true
      setError(noticeOf(reason))
      setLoading(false)
    }
  }

  /** Reads down to the place `cut` names, after the read under way; without one, one segment. */
  const load = async (cut: Omit<FeedCut, 'before' | 'tail'> = {}): Promise<void> => {
    const signal = reader.current.signal
    while (running.current !== null) await running.current
    if (signal.aborted || now.current.from === 0 || latest.current.off()) return
    const reading = read({ ...cut, before: now.current.from }, signal)
    running.current = reading
    await reading
    if (running.current === reading) running.current = null
  }

  /** Reads segments until enough of the feed stands above the view. */
  const fill = () => {
    const list = latest.current.list.current
    if (list === null || failed.current || running.current !== null || now.current.from === 0 || latest.current.off()) return
    if (list.scrollTop >= RESERVE * list.clientHeight) return
    void load().then(fill)
  }

  const retry = () => {
    failed.current = false
    setError(null)
    void load().then(fill)
  }

  useEffect(() => {
    if (reader.current.signal.aborted) reader.current = new AbortController()
    return () => reader.current.abort()
  }, [])

  return { past, pastNow: now, openedAt, loading, error, open, setPast, reset, load, fill, retry }
}
