import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { stillMotion } from '../ui/landing.js'
import { STEP_MS } from '../ui/motion.js'
import { drop, slide } from '../ui/slide.js'

/** The gaps of `styles/chain.css`: under the archive's line, a section's line, between sections, over the next line. */
const ARCHIVE_GAP = 6
const ROWS_GAP = 8
const SECTION_GAP = 18
const NEXT_GAP = 16

interface Archive {
  shown: number
  /** The archive's lowest row. */
  last: string | undefined
  bump: number | undefined
  onOpen: () => void
  onMore: () => void
  /** The rows are out of sight: the state may let them go. */
  onFold: () => void
}

/**
 * The archive's motion: a press slides its rows out from under the line or back, the chain under them with it. Only a press
 * does it: an archive a link opened stands open at once. `folding` — the rows are on their way out, the line is folded already.
 */
export function useArchiveFold({ shown, last, bump, onOpen, onMore, onFold }: Archive) {
  const listRef = useRef<HTMLOListElement>(null)
  const [folding, setFolding] = useState(false)
  const pressed = useRef(false)
  const was = useRef({ shown, last, folding, height: 0 })
  /** The room of a row that came at the end in this frame: the frame's next render brings the beat it comes on. */
  const came = useRef(0)
  const fold = useRef(onFold)
  fold.current = onFold

  useLayoutEffect(() => {
    const node = listRef.current
    const before = was.current
    const height = node === null ? 0 : node.offsetHeight + ARCHIVE_GAP
    was.current = { shown, last, folding, height }
    if (node === null) return
    if (folding !== before.folding) {
      slide(node, { edge: 'top', hide: folding ? height : 0 })
      return
    }
    if (shown > before.shown && pressed.current) {
      pressed.current = false
      slide(node, { edge: 'top', added: height - before.height })
      return
    }
    if (last !== before.last && before.last !== undefined && height > before.height) {
      came.current = height - before.height
      requestAnimationFrame(() => (came.current = 0))
    }
    if (bump !== undefined && came.current > 0) {
      slide(node, { edge: 'bottom', added: came.current, delay: bump })
      came.current = 0
    }
  }, [shown, last, folding, bump])

  useEffect(() => {
    if (!folding) return
    const timer = setTimeout(() => {
      setFolding(false)
      fold.current()
    }, stillMotion() ? 0 : STEP_MS)
    return () => clearTimeout(timer)
  }, [folding])

  return {
    listRef,
    folding,
    open: () => {
      if (folding) return setFolding(false)
      pressed.current = true
      onOpen()
    },
    more: () => {
      pressed.current = true
      onMore()
    },
    fold: () => {
      pressed.current = false
      if (stillMotion()) onFold()
      else setFolding(true)
    },
  }
}

interface Milestones {
  listRef: RefObject<HTMLElement | null>
  view: string
  /** How many sections stand open. */
  sections: number
  onReveal: () => void
  /** Folds the section of this index and those after it. */
  onFold: (index: number) => void
}

/**
 * The motion of the milestones a press opens or folds: the rows open under the pressed line, which stays where it is, and
 * what stands under them moves with them. `folding` — the index of the section on its way out: its line is a folded one already.
 */
export function useMilestoneFold({ listRef, view, sections, onReveal, onFold }: Milestones) {
  const [fold, setFold] = useState<{ index: number; view: string } | null>(null)
  const pressed = useRef(false)
  const was = useRef({ sections, view, folding: null as number | null })
  const moved = useRef(new Set<HTMLElement>())
  const commit = useRef(onFold)
  commit.current = onFold
  if (fold !== null && (fold.view !== view || fold.index >= sections)) setFold(null)
  const folding = fold !== null && fold.view === view && fold.index < sections ? fold.index : null

  useLayoutEffect(() => {
    const before = was.current
    was.current = { sections, view, folding }
    const list = listRef.current
    if (list === null) return
    const all = [...list.querySelectorAll<HTMLElement>(':scope > .chain__section')]
    const next = list.parentElement!.querySelector<HTMLElement>(':scope > .chain__milestone--hidden')
    const move = (node: HTMLElement, how: Parameters<typeof slide>[1]) => {
      if (slide(node, how)) moved.current.add(node)
    }
    /** What a fold at `index` hides, each with the room it takes. */
    const parts = (index: number): [HTMLElement, number][] => {
      const rows = all[index]?.querySelector<HTMLElement>(':scope > .chain__blocks')
      return [
        ...(rows == null ? [] : [[rows, rows.offsetHeight + ROWS_GAP] as [HTMLElement, number]]),
        ...all.slice(index + 1).map((section): [HTMLElement, number] => [section, section.offsetHeight + SECTION_GAP]),
        ...(next === null ? [] : [[next, next.offsetHeight + NEXT_GAP] as [HTMLElement, number]]),
      ]
    }
    // A folded line stands a little closer to the row above it than an open milestone's.
    const nearer = SECTION_GAP - NEXT_GAP

    if (folding !== null && before.folding === null) {
      move(all[folding]!, { edge: 'top', hide: nearer })
      for (const [node, room] of parts(folding)) move(node, { edge: 'bottom', hide: room })
      return
    }
    if (folding === null && before.folding !== null) {
      const back = sections === before.sections && view === before.view
      for (const node of moved.current) {
        if (!back || !node.isConnected) drop(node)
        else slide(node, { edge: node === all[before.folding] ? 'top' : 'bottom' })
      }
      moved.current.clear()
      return
    }
    if (sections > before.sections && pressed.current) {
      const opened = all.at(-1)!
      if (next?.contains(document.activeElement) === true || document.activeElement === document.body) {
        opened.querySelector<HTMLElement>('.chain__toggle')?.focus({ preventScroll: true })
      }
      move(opened, { edge: 'top', added: nearer })
      for (const [node, room] of parts(all.length - 1)) move(node, { edge: 'bottom', added: room })
    }
    pressed.current = false
  }, [folding, sections, view])

  useEffect(() => {
    if (folding === null) return
    const timer = setTimeout(() => {
      setFold(null)
      commit.current(folding)
    }, STEP_MS)
    return () => clearTimeout(timer)
  }, [folding])

  return {
    folding,
    reveal: () => {
      pressed.current = true
      onReveal()
    },
    fold: (index: number) => {
      if (stillMotion()) onFold(index)
      else setFold({ index, view })
    },
    unfold: () => setFold(null),
  }
}

/**
 * The motion of a milestone that is open only for a ghost: it slides open with the ghost and shut as the ghost goes. It has
 * no "add" row; the one that comes with the landed task is uncovered, not put in at once.
 */
export function useGhostSections(listRef: RefObject<HTMLElement | null>): void {
  /** The sections of the last render, and whether each was on its way out. */
  const was = useRef(new Map<HTMLElement, boolean>())

  useLayoutEffect(() => {
    const before = was.current
    was.current = new Map()
    for (const section of listRef.current?.querySelectorAll<HTMLElement>('.chain__section--ghost') ?? []) {
      const gone = section.matches('.chain__section--gone')
      was.current.set(section, gone)
      const room = section.offsetHeight + SECTION_GAP
      if (!before.has(section)) slide(section, { edge: 'bottom', added: room })
      else if (gone !== before.get(section)) slide(section, { edge: 'bottom', hide: gone ? room : 0 })
    }
    for (const section of before.keys()) {
      if (!section.isConnected || was.current.has(section)) continue
      const add = section.querySelector<HTMLElement>('.chain__add')
      if (add !== null) slide(add, { edge: 'bottom', added: add.offsetHeight + ROWS_GAP })
    }
  })
}

/** Where the button stood in the painted page, and what stands under its rows once they are here. */
interface More {
  rows: HTMLElement
  button: HTMLElement
  under: HTMLElement | null
  /** The painted places of the button and of what is under it, or the end of the rows. */
  top: number
  end: number
}

/**
 * The motion of a long milestone's "N more": its rows come out from behind the button, which moves down with all under
 * it. A press while it moves goes on from where the button is. `press` goes before the state's change.
 */
export function useMoreRows(): { press: (button: HTMLElement) => void } {
  const from = useRef<More | null>(null)
  const running = useRef<Animation[]>([])

  useLayoutEffect(() => {
    const more = from.current
    from.current = null
    if (more === null || stillMotion() || document.hidden || typeof more.rows.animate !== 'function') return
    for (const animation of running.current) animation.cancel()
    running.current = []
    const { rows } = more
    const under = more.button.isConnected ? more.button : more.under
    const edge = more.button.isConnected ? more.top : more.end
    const down = (under === null ? endOf(rows) : under.offsetTop) - edge
    if (down <= 0) return
    const play = (node: HTMLElement, frames: Keyframe[]) => {
      running.current.push(node.animate(frames, { duration: STEP_MS, easing: 'ease-out' }))
    }
    const mover = under ?? rows
    const name = under === null ? 'marginBottom' : 'marginTop'
    const margin = Number.parseFloat(getComputedStyle(mover)[name]) || 0
    play(mover, [{ [name]: `${margin - down}px` }, { [name]: `${margin}px` }])
    for (const row of rows.children) {
      if (row === under) break
      if (!(row instanceof HTMLElement)) continue
      const cut = endOf(row) - edge
      if (cut > 0) play(row, [cut, cut - down].map((inset) => ({ clipPath: `inset(-12px -40px ${inset}px)` })))
    }
  })

  return {
    press: (button) => {
      const item = button.closest('li')!
      const rows = item.parentElement!
      const next = item.nextElementSibling
      const under = next instanceof HTMLElement ? next : null
      from.current = { rows, button: item, under, top: item.offsetTop, end: under === null ? endOf(rows) : under.offsetTop }
    },
  }
}

function endOf(node: HTMLElement): number {
  return node.offsetTop + node.offsetHeight
}
