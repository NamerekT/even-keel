import { useEffect, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { fetchStart, type FileStart } from '../live/reads.js'
import { RETRY_DELAYS } from './InboxImage.js'

export type FileRead = { is: 'reading' } | { is: 'read'; start: FileStart } | { is: 'gone' } | { is: 'error'; error: Notice }

const READING: FileRead = { is: 'reading' }

interface Options {
  /** `null` — not read yet: its tile is out of sight. */
  bytes: number | null
  /** A file just sent may not be with the service yet: a 404 is asked again before it counts. */
  waits?: boolean
  cache?: RequestCache
}

/** The start of a file of the chat, `bytes` of it at most; a new `attempt` reads it anew. */
export function useFileStart(url: string | null, attempt: number, { bytes, waits = false, cache }: Options): FileRead {
  const [read, setRead] = useState<FileRead>(READING)
  useEffect(() => {
    setRead(READING)
    if (bytes === null || url === null) return
    const reader = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = (tried: number) => {
      fetchStart(url, bytes, { signal: reader.signal, ...(cache !== undefined && { cache }) }).then(
        (start) => {
          if (reader.signal.aborted) return
          const delay = waits ? RETRY_DELAYS[tried] : undefined
          if (start !== null) setRead({ is: 'read', start })
          else if (delay === undefined) setRead({ is: 'gone' })
          else timer = setTimeout(() => ask(tried + 1), delay)
        },
        (reason: unknown) => {
          if (!reader.signal.aborted) setRead({ is: 'error', error: noticeOf(reason) })
        },
      )
    }
    ask(0)
    return () => {
      clearTimeout(timer)
      reader.abort()
    }
  }, [url, bytes, waits, cache, attempt])
  return read
}
