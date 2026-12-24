import type { CSSProperties, ReactNode } from 'react'
import { useHeldDrawing, type Drawing } from './turnDrawings.js'
import './turnDrawing.css'

const SHAPES: Record<Drawing, ReactNode> = {
  rings: (
    <>
      <circle className="turn-drawing__solid" cx="8" cy="8" r="1.7" />
      <circle className="turn-drawing__ring" cx="8" cy="8" r="7" />
      <circle className="turn-drawing__ring" cx="8" cy="8" r="7" />
    </>
  ),
  scan: [2, 5, 8, 11, 14].map((x) => <path key={x} d={`M${x} 3.6v8.8`} />),
  lines: (
    <>
      <path d="M2.5 3.5h11" />
      <path d="M2.5 8h7.5" />
      <path d="M2.5 12.5h9.5" />
    </>
  ),
  tiles: (
    <>
      <rect className="turn-drawing__solid" x="8.8" y="1.2" width="6" height="6" rx="1.7" />
      <rect className="turn-drawing__solid" x="8.8" y="8.8" width="6" height="6" rx="1.7" />
      <rect className="turn-drawing__solid" x="1.2" y="8.8" width="6" height="6" rx="1.7" />
    </>
  ),
  grid: Array.from({ length: 9 }, (_, index) => (
    <circle key={index} className="turn-drawing__solid" cx={3.2 + (index % 3) * 4.8} cy={3.2 + Math.floor(index / 3) * 4.8} r="1.5" style={{ '--i': index } as CSSProperties} />
  )),
  wave: <path d="M-1 8c1.45-4.6 2.55-4.6 4 0s2.55 4.6 4 0 2.55-4.6 4 0 2.55 4.6 4 0 2.55-4.6 4 0 2.55 4.6 4 0 2.55-4.6 4 0" />,
}

/** What the session does, as a small endless drawing at the left of the turn line; the words beside it say the same. */
export function TurnDrawing({ drawing }: { drawing: Drawing }) {
  const { shown, leaving } = useHeldDrawing(drawing)
  return (
    <span className="turn-drawings" aria-hidden="true">
      {[leaving, shown].map((each) => each !== null && (
        <svg key={each} className={`turn-drawing turn-drawing--${each}${each === leaving ? ' turn-drawing--leaving' : ''}`} data-drawing={each} viewBox="0 0 16 16">
          {SHAPES[each]}
        </svg>
      ))}
    </span>
  )
}
