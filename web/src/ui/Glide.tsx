import { useRef, type ReactNode } from 'react'
import { useRoomGlide } from './useHeightGlide.js'
import './glide.css'

/**
 * A place whose content comes, goes or is swapped by itself, such as the lines a check puts under a field: its height
 * glides to the content's, and what stands under it rides along. A disclosure with its own button is a `Fold`.
 *
 * The gap over it is its own (`--glide-gap`, the gap of the column around): an empty one takes no room at all.
 * `stale` — the content answers what is no longer typed: it keeps its place, dimmed and out of reach, until the next answer.
 */
export function Glide({ stale = false, className = '', children }: { stale?: boolean; className?: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useRoomGlide(box)
  return (
    <div ref={box} className={`glide ${className}`}>
      <div className={stale ? 'glide__in glide__in--stale' : 'glide__in'} inert={stale} aria-busy={stale || undefined}>
        {children}
      </div>
    </div>
  )
}
