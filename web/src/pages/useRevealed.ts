import { useEffect, useRef, useState } from 'react'
import { milestoneView, type EmptyMilestones, type MilestoneView } from '../ui/milestones.js'

interface Revealed<T> {
  /** The chain's rows, a ghost's stand-in among them. */
  blocks: T[]
  /** The row is only a ghost's stand-in: what it opens folds when it goes. */
  ghost: (block: T) => boolean
  /** The row whose milestone is open, a ghost's too. */
  target: string
  /** The same without the ghost. */
  held: string
  /** A task is landing: its milestone stays open after the landing. */
  arriving: boolean
  empty: EmptyMilestones | undefined
}

/**
 * Which milestones of the chain stand open. A run that comes in above the open ones — a task without a milestone landing
 * among them — does not fold the last of them (BTN-1642); a ghost opens and holds milestones only while it stands.
 */
export function useRevealed<T extends { id: string; milestone: string | null; open: boolean }>({ blocks, ghost, target, held, arriving, empty }: Revealed<T>) {
  const [revealed, setRevealed] = useState(0)
  const own = milestoneView(blocks.filter((block) => !ghost(block)), revealed, held, empty)
  const tail = own.sections.at(-1)?.milestone
  const following = own.next?.milestone

  const bare = milestoneView(blocks, revealed, held, empty)
  const pushed = bare.next !== null && bare.next.milestone !== null && bare.next.milestone === tail
  const open = pushed ? bare.revealed + 1 : revealed
  const view: MilestoneView<T> = milestoneView(blocks, open, target, empty)
  const settled = milestoneView(blocks, open, held, empty).sections.length

  const keep = arriving ? view.revealed : 0
  useEffect(() => setRevealed((current) => Math.max(current, keep)), [keep])

  const lastShown = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (following !== undefined && following !== null && following === lastShown.current) setRevealed(own.revealed + 1)
    else lastShown.current = tail
  }, [tail, following, own.revealed])

  return {
    view,
    /** How many sections stand open without the ghost. */
    settled,
    reveal: () => setRevealed(view.revealed + 1),
    /** Leaves this many of the revealed milestones open. */
    fold: (kept: number) => {
      lastShown.current = undefined
      setRevealed(kept)
    },
  }
}
