import { createContext, useContext, useEffect, useState } from 'react'
import type { LeakInside, LeaksQuery } from '../../../src/stats/leaks.js'
import type { StatsAnswer } from '../../../src/stats/model.js'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { t } from '../i18n/index.js'
import { useLive } from '../live/context.js'
import type { CallRef, Item } from './items.js'

/** What one window has read so far, by the read's key: a row opened again shows its details at once. */
export const KeptReads = createContext<Map<string, unknown>>(new Map())

export type Read<T> = { state: 'waiting' } | { state: 'ok'; data: T } | { state: 'failed'; error: Notice }

/** A read made once a window; a failed one is not kept: opening the row again or `retry` asks anew. `key` `null` — nothing to read yet. */
export function useKeptRead<T>(key: string | null, load: () => Promise<T>): { read: Read<T>; retry: () => void } {
  const kept = useContext(KeptReads)
  const [, redraw] = useState(0)
  const [failed, setFailed] = useState<{ key: string; error: Notice } | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (key === null || kept.has(key)) return
    let alive = true
    setFailed(null)
    load().then(
      (data) => {
        kept.set(key, data)
        if (alive) redraw((count) => count + 1)
      },
      (reason: unknown) => alive && setFailed({ key, error: noticeOf(reason) }),
    )
    return () => {
      alive = false
    }
  }, [key, attempt])
  const read: Read<T> = key !== null && kept.has(key) ? { state: 'ok', data: kept.get(key) as T } : failed !== null && failed.key === key ? { state: 'failed', error: failed.error } : { state: 'waiting' }
  return { read, retry: () => setAttempt(attempt + 1) }
}

/** The answer's data; stats that went off or broke since the page read them are an error of this read. */
function dataOf<T>(answer: StatsAnswer<T>): T {
  if (answer.state === 'ok') return answer.data
  if (answer.state === 'error') throw new Error(t.stats.dbError(answer.error))
  if (answer.state === 'timeout') throw new Error(t.stats.timeout)
  throw new Error(answer.state === 'newer' ? t.stats.newer(answer.version, answer.known) : t.stats.disabled)
}

/** What is inside a row, `query` — the page's own. */
export function useLeakInside(item: Item, query: LeaksQuery | null) {
  const { leakInside } = useLive()
  const of = item.inside
  const key = of === undefined || query === null ? null : JSON.stringify([query, of])
  return useKeptRead<LeakInside>(key, async () => dataOf(await leakInside({ ...query!, of: of! })))
}

/** Of a long answer only its start is asked for: 32,000 characters are more than the window shows. */
export function useCallStart(call: CallRef | null) {
  const { call: read } = useLive()
  return useKeptRead(call === null ? null : JSON.stringify(call), async () => {
    const { sessionId, callId } = call!
    const io = await read(sessionId, callId, { start: true })
    // A machine of an older build gives the end of a long answer whatever was asked.
    return io?.outputSize !== undefined && io.outputStart !== true ? read(sessionId, callId, { all: true }) : io
  })
}
