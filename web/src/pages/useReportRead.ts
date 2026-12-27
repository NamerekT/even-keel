import { useEffect, useRef, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { useLive } from '../live/context.js'

export interface ReportRead<T> {
  /** The last answer to this very question; `null` — none yet. */
  data: T | null
  error: Notice | null
  retry: () => void
}

/**
 * A read of the reports, made again when the service says they changed: what is on the page stays until the new answer.
 * With a `memory`, the last answer to the question stands from the first render of another mount too.
 */
export function useReportRead<T>(name: string, body: Record<string, unknown>, memory?: Map<string, T>): ReportRead<T> {
  const { read, onReports } = useLive()
  const key = JSON.stringify([name, body])
  const [answer, setAnswer] = useState<{ key: string; data: T | null; error: Notice | null }>({ key, data: null, error: null })
  const [version, setVersion] = useState(0)
  const latest = useRef(0)
  const again = () => setVersion((count) => count + 1)

  useEffect(() => onReports(again), [onReports])
  useEffect(() => {
    const call = ++latest.current
    const landed = (next: { data: T } | { error: Notice }) => {
      if (call !== latest.current) return
      if ('data' in next) memory?.set(key, next.data)
      setAnswer((before) => ({ key, data: before.key === key ? before.data : null, error: null, ...next }))
    }
    read<T>(name, body).then(
      (data) => landed({ data }),
      (reason: unknown) => landed({ error: noticeOf(reason) }),
    )
    return () => {
      latest.current++
    }
  }, [key, version])

  const kept = memory?.get(key) ?? null
  return answer.key === key ? { data: answer.data ?? kept, error: answer.error, retry: again } : { data: kept, error: null, retry: again }
}
