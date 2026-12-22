import { useLayoutEffect, useRef, type RefObject } from 'react'
import { rise, settle, slide } from '../ui/slide.js'

interface Shown {
  view: string
  /** The stops' rows and the open choice, by name. */
  stops: string
  nodes: ReadonlySet<Element>
  /** The room over each task row, and between a section's last one and its end. */
  rooms: Map<HTMLElement, number>
}

/**
 * The motion of a stop block put into the chain, taken out of it or chosen: a new row is uncovered as what stands under
 * it moves down, and what stood under a gone one comes up. A stop that only changes its place or its time is not its
 * business: the drag and `useRowSizes` move those. Call it before `useRowSizes`, which adds margins of its own.
 */
export function useStopSlide(listRef: RefObject<HTMLElement | null>, view: string): void {
  const committed = useRef(view)
  const risen = useRef<HTMLElement[]>([])
  // Read in the render: the commit takes the gone rows away, and a slide under way is part of what the user sees.
  const before = listRef.current === null ? null : read(listRef.current, committed.current)

  useLayoutEffect(() => {
    committed.current = view
    const list = listRef.current
    if (list === null || before === null || before.view !== view || stopsOf(list) === before.stops) return
    for (const node of risen.current) settle(node)
    risen.current = []

    for (const [mark, room] of read(list, view).rooms) {
      const was = before.rooms.get(mark)
      const grown = was === undefined ? 0 : room - was
      if (Math.abs(grown) <= 1) continue
      const over = tailOf(mark)
      const came = over.find((node) => node.matches('.act') && !before.nodes.has(node))
      if (came !== undefined) {
        slide(came, { edge: 'bottom', added: grown })
        continue
      }
      const under = mark.matches('ol') ? over.at(-1) : mark
      if (under === undefined) continue
      rise(under, -grown)
      risen.current.push(under)
    }
  })
}

const isTask = (node: Element) => node.matches('li[data-block]:not(.act)')

/** What stands over a task row up to the one before it, or after the section's last one when `mark` is the list. */
function tailOf(mark: HTMLElement): HTMLElement[] {
  const found: HTMLElement[] = []
  let node = mark.matches('ol') ? mark.lastElementChild : mark.previousElementSibling
  for (; node !== null && !isTask(node); node = node.previousElementSibling) {
    if (node.matches('li:not(.stop-gap)')) found.unshift(node as HTMLElement)
  }
  return found
}

function stopsOf(list: HTMLElement): string {
  return [...list.querySelectorAll<HTMLElement>('.act')].map((node) => node.dataset.block ?? 'choice').sort().join()
}

function read(list: HTMLElement, view: string): Shown {
  const rooms = new Map<HTMLElement, number>()
  for (const rows of list.querySelectorAll<HTMLElement>('.chain__blocks')) {
    let end = rows.offsetTop
    for (const row of rows.children) {
      if (!(row instanceof HTMLElement) || !isTask(row)) continue
      rooms.set(row, row.offsetTop - end)
      end = row.offsetTop + row.offsetHeight
    }
    rooms.set(rows, rows.offsetTop + rows.offsetHeight - end)
  }
  return { view, stops: stopsOf(list), nodes: new Set(list.querySelectorAll('.act')), rooms }
}
