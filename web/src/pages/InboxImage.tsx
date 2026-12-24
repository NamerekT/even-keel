import { useEffect, useState, type ComponentProps } from 'react'

// A newly sent file may not be in the transcript yet. A cleaned-up worktree's file is gone for good.
export const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16000, 32000, 60000]

/**
 * The address of a file of the service that may not be there yet, asked again a few times after each failure. `onGone`
 * tells that the last attempt failed too.
 */
function useRetried(src: string, onGone?: () => void): { src: string; onError: () => void } {
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const delay = RETRY_DELAYS[attempt]
    if (!failed || delay === undefined) return
    const timer = setTimeout(() => {
      setFailed(false)
      setAttempt(attempt + 1)
    }, delay)
    return () => clearTimeout(timer)
  }, [attempt, failed])
  const onError = () => (attempt < RETRY_DELAYS.length ? setFailed(true) : onGone?.())
  return { src: attempt === 0 ? src : retried(src, attempt), onError }
}

/** The address with its attempt in the query, before a fragment such as `firstFrame`'s. */
export function retried(src: string, attempt: number): string {
  const hash = src.indexOf('#')
  const [path, fragment] = hash === -1 ? [src, ''] : [src.slice(0, hash), src.slice(hash)]
  return `${path}${path.includes('?') ? '&' : '?'}retry=${attempt}${fragment}`
}

/**
 * A video's address that asks for its first frame: Safari on iOS draws no frame for `preload="metadata"` until a
 * position is asked for, so a thumbnail is a blank tile with ▶ (BTN-1899). A blob URL takes the fragment too.
 */
export function firstFrame(src: string): string {
  return src.includes('#') ? src : `${src}#t=0.001`
}

/** A picture of the service that may not be there yet: retried a few times before it stays broken. */
export function InboxImage({ src, onGone, ...props }: ComponentProps<'img'> & { src: string; onGone?: () => void }) {
  return <img {...props} {...useRetried(src, onGone)} />
}

/** A video of the service that may not be there yet, as `InboxImage` (BTN-1704). */
export function InboxVideo({ src, onGone, ...props }: ComponentProps<'video'> & { src: string; onGone?: () => void }) {
  return <video {...props} {...useRetried(src, onGone)} />
}
