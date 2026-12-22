import { useEffect, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import type { Chunk } from './chunk.js'
import { ChunkWait, type ChunkWaitProps } from './ChunkWait.js'

interface Props<C> extends ChunkWaitProps {
  chunk: Chunk<C>
  /** The window itself, once its component is in. */
  children: (Window: C) => ReactNode
}

/**
 * A modal window from a chunk of its own (BTN-2226). A chunk fetched already opens the window in this very render; else
 * `ChunkWait` stands in, and the window takes its place unseen. Not `Suspense`: that shows its fallback for a loaded
 * chunk too, holds it for 300 ms, and may paint a frame between the two dialogs.
 */
export function LazyWindow<C>({ chunk, children, ...wait }: Props<C>) {
  const [Window, setWindow] = useState(() => chunk.ready())
  const [failure, setFailure] = useState<{ reason: unknown } | null>(null)
  const waitingSince = useRef<number | null>(null)

  useEffect(() => {
    if (Window !== null) return
    waitingSince.current ??= performance.now()
    let alive = true
    chunk.load().then(
      // A synchronous commit runs its effects before the next paint: one dialog closes and the other opens in one frame.
      (loaded) => alive && flushSync(() => setWindow(() => loaded)),
      (reason: unknown) => alive && setFailure({ reason }),
    )
    return () => {
      alive = false
    }
  }, [])

  // As a failed `lazy`: a chunk gone with an old build reloads the page (`reloadOnMissingChunk`).
  if (failure !== null) throw failure.reason
  if (Window === null) return <ChunkWait {...wait} />
  return (
    <>
      {children(Window)}
      {waitingSince.current !== null && <GoOn since={waitingSince.current} />}
    </>
  )
}

/**
 * Moves the entrances of the window just opened to where the placeholder's are, so nothing fades in twice. Stands after
 * the window: its effect runs once the window's own have opened the dialog.
 */
function GoOn({ since }: { since: number }) {
  useEffect(() => {
    const age = performance.now() - since
    for (const dialog of document.querySelectorAll('dialog[open]')) {
      for (const animation of dialog.getAnimations({ subtree: true })) {
        if ('animationName' in animation && Number(animation.currentTime ?? 0) < age) animation.currentTime = age
      }
    }
  }, [])
  return null
}
