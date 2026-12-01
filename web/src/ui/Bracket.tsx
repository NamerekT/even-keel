import { useEffect, useLayoutEffect, useRef } from 'react'
import { bracketRuns, runShift, type BracketRow, type Shift } from './bracketPath.js'
import './bracket.css'

const SVG = 'http://www.w3.org/2000/svg'

interface Props {
  /** Picks the blocker rows among the rows with `data-block`. */
  blockers: string
  /** A drag's shifts of the rows by `data-block` id, `null` while nothing is dragged. */
  moves?: ReadonlyMap<string, Shift> | null
  /** A drop still glides: the brackets whose rows moved apart in the drag's last frame stay hidden till it is over. */
  settling?: boolean
}

/**
 * The blockers' brackets of a `.chain__blocks` list (BTN-1714): the last item of the list, one SVG path per bracket
 * drawn from its rows' layout. The paths are redrawn on each render and whenever the list or a row changes its size.
 * A drag moves a bracket with its rows, or hides it while they move apart (BTN-1946); the rest stand still.
 */
export function Bracket({ blockers, moves = null, settling = false }: Props) {
  const svgRef = useRef<SVGSVGElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const watched = useRef<Set<Element>>(new Set())
  const apart = useRef<Set<string>>(new Set())
  const latest = useRef({ moves, settling })
  latest.current = { moves, settling }

  const draw = () => {
    const svg = svgRef.current
    const list = svg?.closest('ol')
    if (!svg || !list) return
    const items = [...list.children].filter((each): each is HTMLElement => each instanceof HTMLElement && each.dataset.block !== undefined)
    const rows: BracketRow[] = items.map((each) => ({
      id: each.dataset.block!,
      left: each.offsetLeft,
      top: each.offsetTop,
      height: each.offsetHeight,
      blocker: each.matches(blockers),
    }))
    svg.setAttribute('width', String(list.offsetWidth))
    svg.setAttribute('height', String(list.offsetHeight))
    const runs = bracketRuns(rows)
    const { moves, settling } = latest.current
    if (moves !== null) apart.current = new Set(runs.filter((run) => runShift(run.ids, moves) === null).map(runKey))
    else if (!settling) apart.current = new Set()
    while (svg.children.length > runs.length) svg.lastElementChild!.remove()
    while (svg.children.length < runs.length) svg.appendChild(document.createElementNS(SVG, 'path'))
    runs.forEach((run, index) => {
      const path = svg.children[index] as SVGPathElement
      path.setAttribute('d', run.d)
      const hidden = apart.current.has(runKey(run))
      path.classList.toggle('bracket__run--apart', hidden)
      const shift = moves === null || hidden ? null : runShift(run.ids, moves)
      path.style.transform = shift === null || (shift.x === 0 && shift.y === 0) ? '' : `translate(${shift.x}px, ${shift.y}px)`
    })
    watch([list, ...items])
  }

  // Only a newly seen element is observed: observing one again would fire the observer anew and redraw in a loop.
  const watch = (elements: Element[]) => {
    const current = observer.current
    if (current === null) return
    const now = new Set(elements)
    for (const each of watched.current) if (!now.has(each)) current.unobserve(each)
    for (const each of now) if (!watched.current.has(each)) current.observe(each)
    watched.current = now
  }

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(() => draw())
    draw()
    return () => {
      observer.current?.disconnect()
      observer.current = null
      watched.current = new Set()
    }
  }, [blockers])
  useLayoutEffect(draw)

  return (
    <li className="bracket" aria-hidden="true">
      <svg ref={svgRef} className="bracket__lines" />
    </li>
  )
}

const runKey = (run: { ids: string[] }) => run.ids.join(' ')
