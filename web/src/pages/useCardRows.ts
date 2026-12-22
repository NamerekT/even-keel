import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export interface PendingRow {
  key: string
  kind: 'add' | 'remove'
  /** The tracker took it: the row waits only for the card's next read. */
  landed: boolean
}

export interface PendingRows {
  /** Rows on their way in that the card does not hold yet, in the order they were added. */
  adding: string[]
  /** The row is on its way out. */
  leaving: (key: string) => boolean
  /** Runs the write with the row marked; `write` answers whether the tracker took it. */
  mark: (key: string, kind: PendingRow['kind'], write: () => Promise<boolean>) => Promise<boolean>
}

/**
 * Labels and links between the press and the card's next read (BTN-2233): a row that is not saved yet is drawn dimmed,
 * never as a saved one, and a refusal takes it back. `read` is what the card holds; a new one drops the landed marks.
 */
export function usePendingRows(read: unknown): PendingRows {
  const [rows, setRows] = useState<PendingRow[]>([])
  // Before the paint: a landed row must not show beside its own copy from the card.
  useLayoutEffect(() => setRows((now) => (now.some((row) => row.landed) ? now.filter((row) => !row.landed) : now)), [read])

  const mark: PendingRows['mark'] = async (key, kind, write) => {
    const row: PendingRow = { key, kind, landed: false }
    const same = (each: PendingRow) => each.key === key && each.kind === kind
    setRows((now) => [...now.filter((each) => !same(each)), row])
    const ok = await write()
    setRows((now) => (ok ? now.map((each) => (same(each) ? { ...each, landed: true } : each)) : now.filter((each) => !same(each))))
    return ok
  }
  return {
    adding: rows.filter((row) => row.kind === 'add').map((row) => row.key),
    leaving: (key) => rows.some((row) => row.kind === 'remove' && row.key === key),
    mark,
  }
}

/** The rows that came after the list of `owner` was first drawn: only they enter with a move. */
export function useNewcomers(owner: string, keys: readonly string[]): (key: string) => boolean {
  const first = useRef({ owner, keys: new Set(keys) })
  if (first.current.owner !== owner) first.current = { owner, keys: new Set(keys) }
  // One taken off and put back is a newcomer again.
  useEffect(() => {
    for (const key of first.current.keys) if (!keys.includes(key)) first.current.keys.delete(key)
  })
  return (key) => !first.current.keys.has(key)
}

/**
 * A field that opens in the place of its button takes the focus with it as it shuts: `keep()` before a shut by a key
 * puts the focus on the button that comes back. A shut by a press elsewhere leaves it where the press put it.
 */
export function useFocusBack<E extends HTMLElement>(open: boolean): { button: RefObject<E | null>; keep: () => void } {
  const button = useRef<E>(null)
  const kept = useRef(false)
  useLayoutEffect(() => {
    if (open || !kept.current) return
    kept.current = false
    button.current?.focus({ preventScroll: true })
  }, [open])
  return { button, keep: () => (kept.current = true) }
}
