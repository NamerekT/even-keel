import { useEffect, useRef, useState } from 'react'
import { stillMotion } from './landing.js'
import { type Pace, typedAt } from './typing.js'

/**
 * A line typed part by part with a hold between parts. Typing runs once per mount — key the component to type
 * a new line; a changed number in the same line is taken over as it is. `delay` holds the first character back
 * by that many ms; `still` at mount shows the line whole, untyped.
 */
export function Typed({
  parts,
  pace,
  className,
  delay = 0,
  still = false,
}: {
  parts: string[]
  pace: Pace
  className: string
  delay?: number
  still?: boolean
}) {
  const latest = useRef(parts)
  latest.current = parts
  // The delay is read on every frame: a motion mark may set it a render after the line mounted.
  const latestDelay = useRef(delay)
  latestDelay.current = delay
  const mountedAt = useRef<number | null>(null)
  // -1 — the delay is not over yet.
  const [shown, setShown] = useState(() => (still || stillMotion() ? Infinity : -1))

  useEffect(() => {
    if (shown === Infinity) return
    mountedAt.current ??= performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const elapsed = now - mountedAt.current! - latestDelay.current
      const count = elapsed < 0 ? -1 : typedAt(latest.current, elapsed, pace)
      const done = count >= latest.current.join('').length
      setShown(done ? Infinity : count)
      if (!done) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  return <TypedLine text={parts.join('')} shown={shown} className={className} />
}

/** `shown` characters of `text` with the caret after them; -1 — none shown and no caret yet. */
export function TypedLine({ text, shown, className }: { text: string; shown: number; className: string }) {
  const typed = Math.max(0, shown)
  return (
    <p className={className}>
      <span className="typed__all">{text}</span>
      <span aria-hidden="true">
        {text.slice(0, typed)}
        {typed < text.length && (
          <>
            {shown >= 0 && <span className="typed__caret" />}
            <span className="typed__rest">{text.slice(typed)}</span>
          </>
        )}
      </span>
    </p>
  )
}
