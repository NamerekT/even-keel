import { useState, useSyncExternalStore } from 'react'

/** At this window width and below the rail stands folded until the person unfolds it. */
const CLOSE = '(max-width: 1100px)'
const FOLD_KEY = 'even-keel.rail'
const QUIET_KEY = 'even-keel.rail.quiet'
const LOCK_KEY = 'even-keel.rail.lock'
/** A screen with nothing to point with: a list that went away could not be called back. */
const NO_HOVER = '(hover: none)'

type Choice = Partial<Record<'wide' | 'close', boolean>>

function choiceOf(saved: string | null): Choice {
  try {
    const read = JSON.parse(saved ?? '{}') as unknown
    return typeof read === 'object' && read !== null ? read : {}
  } catch {
    return {}
  }
}

/** Whether the rail is folded: the person's choice for windows of this kind, else only a close one folds it. */
export function foldedIn(saved: string | null, close: boolean): boolean {
  const own = choiceOf(saved)[close ? 'close' : 'wide']
  return typeof own === 'boolean' ? own : close
}

/** The choice to save: that of the other kind of window stays. */
export const withFold = (saved: string | null, close: boolean, folded: boolean): string => JSON.stringify({ ...choiceOf(saved), [close ? 'close' : 'wide']: folded })

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

const watching = (media: string) => (onChange: () => void) => {
  const query = window.matchMedia(media)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}
const watchClose = watching(CLOSE)
const watchHover = watching(NO_HOVER)

/** Whether the list stands beside the page, kept in this browser for windows of every width. */
export function useRailLock(): [locked: boolean, hovers: boolean, lock: (locked: boolean) => void] {
  const hovers = useSyncExternalStore(watchHover, () => !window.matchMedia(NO_HOVER).matches)
  const [locked, setLocked] = useState(() => stored(LOCK_KEY) !== 'loose')
  const lock = (next: boolean) => {
    setLocked(next)
    store(LOCK_KEY, next ? 'locked' : 'loose')
  }
  return [locked, hovers, lock]
}

export function useRailFold(): [folded: boolean, fold: (folded: boolean) => void] {
  const close = useSyncExternalStore(watchClose, () => window.matchMedia(CLOSE).matches)
  const [saved, setSaved] = useState(() => stored(FOLD_KEY))
  const fold = (folded: boolean) => {
    const next = withFold(saved, close, folded)
    setSaved(next)
    store(FOLD_KEY, next)
  }
  return [foldedIn(saved, close), fold]
}

/** Whether the quiet projects are unfolded, kept in this browser. */
export function useQuietOpen(): [open: boolean, setOpen: (open: boolean) => void] {
  const [open, setOpen] = useState(() => stored(QUIET_KEY) === 'open')
  return [
    open,
    (next) => {
      setOpen(next)
      store(QUIET_KEY, next ? 'open' : 'closed')
    },
  ]
}

/**
 * The projects that stand in the main part though they belong under a fold: the open page's one while its fold is shut.
 * Under the pointer (`over`) none goes back, and one shown stays while its page is open even if the fold opens.
 */
export function liftedNext(lifted: readonly string[], { over, open, hidden }: { over: boolean; open: string | null; hidden: boolean }): string[] {
  const kept = lifted.filter((project) => over || project === open)
  return open !== null && hidden && !kept.includes(open) ? [...kept, open] : kept
}
