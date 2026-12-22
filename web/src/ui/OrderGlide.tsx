import { Component, type RefObject } from 'react'
import { holdPage } from './holdPage.js'
import { stillMotion } from './landing.js'
import { FAST_MS } from './motion.js'
import { orderMoves, type RowBox, type Span } from './orderMoves.js'

interface Props {
  list: RefObject<HTMLElement | null>
  /** What names the order: the rows glide only in a render that changes it, never in one that filters or adds rows. */
  order: string
}

interface Places {
  top: number
  rows: RowBox[]
}

/**
 * The rows of `list` (`data-glide`, the row's id) glide to their new places when `order` changes, the ones that come into
 * sight fade in (`orderMoves`). It draws nothing. A class, since only `getSnapshotBeforeUpdate` sees the old places right
 * before React moves the rows, whatever changed them since the last render: a fold, a scroll, a glide still running.
 */
export class OrderGlide extends Component<Props> {
  private running: Animation[] = []

  override getSnapshotBeforeUpdate(prev: Props): Places | null {
    const list = this.props.list.current
    return prev.order === this.props.order || list === null || stillMotion() ? null : placesOf(list)
  }

  override componentDidUpdate(prev: Props, _state: unknown, before: Places | null): void {
    const list = this.props.list.current
    if (list === null || prev.order === this.props.order) return
    holdPage(list)
    if (before === null) return
    for (const animation of this.running) animation.cancel()
    const after = placesOf(list)
    const old = before.rows.map((row) => ({ ...row, top: row.top - before.top + after.top }))
    const elements = new Map(rowsOf(list).map((row) => [row.dataset.glide!, row]))
    const behind = colourBehind(list)
    // The colours are read before the first glide starts: a read between them would lay the page out once a row.
    const moves = orderMoves(old, after.rows, spanOf(list), viewOf(list)).map((move) => {
      const row = elements.get(move.id)!
      return { ...move, row, own: getComputedStyle(row).backgroundColor || 'transparent' }
    })
    this.running = moves.map(({ row, own, from, fade, lifted }) => {
      const still = { zIndex: lifted ? 2 : 1, backgroundImage: `${plain(own)}, ${plain(behind)}` }
      return row.animate(
        [
          { translate: `0 ${from}px`, ...still, ...(fade ? { opacity: 0 } : {}) },
          { translate: '0 0', ...still },
        ],
        { duration: FAST_MS, easing: 'ease-out' },
      )
    })
  }

  override render() {
    return null
  }
}

const rowsOf = (list: HTMLElement) => [...list.querySelectorAll<HTMLElement>('[data-glide]')]

function placesOf(list: HTMLElement): Places {
  const rows = rowsOf(list).map((row) => {
    const { top, height } = row.getBoundingClientRect()
    return { id: row.dataset.glide!, top, height }
  })
  return { top: list.getBoundingClientRect().top, rows }
}

function spanOf(element: Element): Span {
  const { top, bottom } = element.getBoundingClientRect()
  return { top, bottom }
}

const plain = (colour: string) => `linear-gradient(${colour}, ${colour})`

/** What the list stands on. Rows have no colour of their own or a translucent one, and texts that cross would mix. */
function colourBehind(list: HTMLElement): string {
  for (let box: HTMLElement | null = list; box !== null; box = box.parentElement) {
    const colour = getComputedStyle(box).backgroundColor
    if (colour !== '' && colour !== 'transparent' && colour !== 'rgba(0, 0, 0, 0)') return colour
  }
  return 'transparent'
}

/** The part of the window the list shows through: the boxes that scroll or clip it cut the window down. */
function viewOf(list: HTMLElement): Span {
  const view = { top: 0, bottom: window.innerHeight }
  for (let box: HTMLElement | null = list; box !== null && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === 'visible') continue
    const { top, bottom } = box.getBoundingClientRect()
    view.top = Math.max(view.top, top)
    view.bottom = Math.min(view.bottom, bottom)
  }
  return view
}
