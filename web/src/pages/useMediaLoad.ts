import { useEffect, useState } from 'react'
import { noticeOf, type Notice } from '../../../src/notice/notice.js'
import { fetchStart } from '../live/reads.js'
import { RETRY_DELAYS, retried } from './InboxImage.js'

export type MediaLoad =
  | { is: 'loading' }
  | { is: 'shown' }
  | { is: 'gone' }
  /** The file is there, and the browser does not draw it. */
  | { is: 'unshowable' }
  | { is: 'error'; error: Notice }

interface Try {
  /** What is loaded: another address starts anew. */
  url: string
  attempt: number
  now: MediaLoad | { is: 'failed' }
}

/** How many times a file not there is asked for again, when the service may only be about to have it. */
const WAITS = 3

interface Options {
  /** The feed is read: before that a remembered address may still turn, and its failure says nothing. */
  known: boolean
  /** The service may not have the file yet. */
  waits: boolean
  /** The service's own address of a file loaded from the browser's memory. */
  service: string | null
}

/**
 * How the loading of a picture or a video goes. Its element says only that it failed, so the page asks the service why:
 * a file that is there is loaded once more, and only then the browser cannot show it.
 */
export function useMediaLoad(url: string | null, { known, waits, service }: Options) {
  const [kept, setKept] = useState<Try | null>(null)
  const address = url?.startsWith('blob:') === true ? service : url
  const fresh: Try = { url: url ?? '', attempt: 0, now: url === null ? { is: known ? 'gone' : 'loading' } : { is: 'loading' } }
  const now = kept === null || kept.url !== url ? fresh : kept
  const { attempt } = now
  const failed = now.now.is === 'failed'

  useEffect(() => {
    if (!failed || !known || url === null) return
    if (address === null) return setKept({ url, attempt, now: { is: 'unshowable' } })
    const asking = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = (tried: number) => {
      fetchStart(address, 1, { signal: asking.signal, cache: 'no-store' }).then(
        (start) => {
          if (asking.signal.aborted) return
          if (start !== null) setKept(attempt === 0 ? { url, attempt: 1, now: { is: 'loading' } } : { url, attempt, now: { is: 'unshowable' } })
          else if (!waits || tried >= WAITS) setKept({ url, attempt, now: { is: 'gone' } })
          else timer = setTimeout(() => ask(tried + 1), RETRY_DELAYS[tried])
        },
        (reason: unknown) => {
          if (!asking.signal.aborted) setKept({ url, attempt, now: { is: 'error', error: noticeOf(reason) } })
        },
      )
    }
    ask(0)
    return () => {
      clearTimeout(timer)
      asking.abort()
    }
  }, [failed, known, url, attempt, address, waits])

  const put = (next: Try['now'], by = 0) => url !== null && setKept({ url, attempt: attempt + by, now: next })
  return {
    load: now.now.is === 'failed' ? ({ is: 'loading' } satisfies MediaLoad) : now.now,
    /** What to load now. */
    src: url === null ? null : attempt === 0 ? url : retried(address ?? url, attempt),
    /** Where a person opens the file. */
    address: address ?? url,
    loaded: () => put({ is: 'shown' }),
    broke: () => put({ is: 'failed' }),
    again: () => put({ is: 'loading' }, 1),
  }
}
