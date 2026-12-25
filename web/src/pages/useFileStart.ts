import { useEffect, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { fetchStart, readStart, type FileStart } from '../live/reads.js'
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

/** The start of a file of the chat by its address, or of one the page holds, `bytes` of it at most; a new `attempt` reads it anew. */
export function useFileStart(from: string | File | null, attempt: number, { bytes, waits = false, cache }: Options): FileRead {
  const [read, setRead] = useState<FileRead>(READING)
  useEffect(() => {
    setRead(READING)
    if (bytes === null || from === null) return
    const reader = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const start = (): Promise<FileStart | null> =>
      typeof from === 'string' ? fetchStart(from, bytes, { signal: reader.signal, ...(cache !== undefined && { cache }) }) : readStart(from, bytes)
    const ask = (tried: number) => {
      start().then(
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
  }, [from, bytes, waits, cache, attempt])
  return read
}
