import type { CSSProperties } from 'react'
import { limitFill } from './limitFill.js'
import './limitCells.css'

/** A share of limit windows drawn as cells: 233 is two full ones and a third of the next. The figure beside it says the rest. */
export function LimitCells({ share }: { share: number }) {
  return (
    <span className="limit-cells" aria-hidden="true">
      {limitFill(share).map((fill, index) => (
        <span key={index} className="limit-cells__cell" style={{ '--fill': `${fill}%` } as CSSProperties} />
      ))}
    </span>
  )
}
