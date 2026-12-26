/** The downloads of a chat on the page: the requests, the polling and the cut of the list into pages (BTN-2479). */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { DownloadAct, DownloadsAsk, DownloadsView } from '../../../src/browser/download-list.js'
import { answerFailure, reach } from './answer.js'

const POLL_MS = 2500
/** While a file is on its way. */
const BUSY_POLL_MS = 1000

async function answered<T>(path: string, init: RequestInit): Promise<T> {
  const response = await reach(path, init)
  const body = (await response.json().catch(() => null)) as { notice?: unknown } | null
  if (!response.ok || body === null) throw answerFailure(path.split('?')[0]!, response.status, body)
  return body as T
}

/** Replaced by `dev:fake` and the tests. */
export const downloadWays = {
  list: (session: string, { q, from, count }: DownloadsAsk, signal: AbortSignal): Promise<DownloadsView> =>
    answered(`/api/tab/downloads?${new URLSearchParams({ session, q, from: String(from), count: String(count) })}`, { cache: 'no-store', signal }),
  act: async (session: string, id: string, act: DownloadAct): Promise<void> => {
    await answered('/api/tab/download-act', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session, id, act }) })
  },
  url: (session: string, id: string): string => `/api/tab/download?${new URLSearchParams({ session, id })}`,
}

/** Asks for the list anew while the page shows its button. `view` stays the last answer, with the ask it answers. */
export function useDownloads(session: string, ask: DownloadsAsk) {
  const [answer, setAnswer] = useState<{ view: DownloadsView; asked: DownloadsAsk } | null>(null)
  const [round, setRound] = useState(0)
  const { q, from, count } = ask
  useEffect(() => {
    const stop = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async () => {
      let wait = POLL_MS
      if (!document.hidden) {
        try {
          const view = await downloadWays.list(session, { q, from, count }, stop.signal)
          if (stop.signal.aborted) return
          setAnswer({ view, asked: { q, from, count } })
          if (view.coming !== null) wait = BUSY_POLL_MS
        } catch {
          // The next round asks again; the tab itself says that the service does not answer.
        }
      }
      if (!stop.signal.aborted) timer = setTimeout(() => void look(), wait)
    }
    void look()
    return () => {
      stop.abort()
      clearTimeout(timer)
    }
  }, [session, q, from, count, round])
  const again = useCallback(() => setRound((now) => now + 1), [])
  return { answer, again }
}

/** The heights of the window's list: of all of it, of the line of a day and of a file. */
export interface PageRoom {
  room: number
  day: number
  row: number
}

/** `days` — the day of each file, newest first. The end, not included, of the page that starts at `from`: at least one file. */
export function pageEnd(days: readonly string[], from: number, { room, day, row }: PageRoom): number {
  let used = 0
  let end = from
  while (end < days.length) {
    used += row + (end === from || days[end] !== days[end - 1] ? day : 0)
    if (used > room && end > from) break
    end++
  }
  return end
}

/** As `pageEnd`, backwards: where the page that ends before `end` starts. */
export function pageStart(days: readonly string[], end: number, { room, day, row }: PageRoom): number {
  let used = 0
  let start = end
  while (start > 0) {
    used += row + (start === end || days[start - 1] !== days[start] ? day : 0)
    if (used > room && start < end) break
    start--
  }
  return start
}

const SEEN = 'even-keel.downloadsSeen'

/** When the newest file the person has seen in a chat's list was taken; kept by the browser. */
export function useSeen(chat: string) {
  const key = `${SEEN}.${chat}`
  const [seen, setSeen] = useState(() => Number(localStorage.getItem(key)) || 0)
  const last = useRef(seen)
  last.current = seen
  const see = useCallback(
    (at: number) => {
      if (at <= last.current) return
      last.current = at
      localStorage.setItem(key, String(at))
      setSeen(at)
    },
    [key],
  )
  return { seen, see }
}
