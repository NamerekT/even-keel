import { useEffect, useRef } from 'react'
import { useOptimistic } from '../live/useOptimistic.js'

export interface CardPick<T> {
  /** What the field shows: the last pick while it is on its way, else the card's value. */
  shown: T
  busy: boolean
  set: (to: T) => void
}

/**
 * A pick of a task card that writes at once (`useOptimistic`, `docs/web/response.md`): it shows at the press, and the
 * card's read after the answer confirms it. `write` gets the value the field held before the pick — the last landed
 * pick's until the card is read anew — so a pick folded after another is not refused as a conflict with it.
 */
export function useCardPick<T>(saved: T, write: (from: T, to: T) => Promise<boolean>): CardPick<T> {
  const from = useRef(saved)
  useEffect(() => {
    from.current = saved
  }, [saved])
  const held = useOptimistic<T>({ pick: saved }, async (_, to) => {
    const ok = await write(from.current, to)
    if (ok) from.current = to
    return ok
  })
  return { shown: held.shown('pick', saved), busy: held.busy('pick'), set: (to) => held.set('pick', to) }
}
