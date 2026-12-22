import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { tipShift } from './chartGeometry.js'

const MARGIN = 8

/** The tip of a chart's column: it stands from the column's middle and, near the window's edge, moves as far as it takes to be read whole. */
export function ChartTip({ side, className = '', children }: { side: 'left' | 'right'; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const tip = ref.current!
    tip.style.translate = ''
    const box = tip.getBoundingClientRect()
    const shift = tipShift(box.left, box.right, document.documentElement.clientWidth, MARGIN)
    if (shift !== 0) tip.style.translate = `${shift}px`
  })
  return (
    <div ref={ref} className={`chart__tip chart__tip--${side} ${className}`} role="tooltip">
      {children}
    </div>
  )
}
